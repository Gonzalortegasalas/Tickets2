import Capacitor
import Photos
import PhotosUI
import UniformTypeIdentifiers

@objc(ParkingPhotos)
final class ParkingPhotos: CAPPlugin, CAPBridgedPlugin, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
    let identifier = "ParkingPhotos"
    let jsName = "ParkingPhotos"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "releaseBatch", returnType: CAPPluginReturnPromise)
    ]
    private var pending: CAPPluginCall?
    private let folder = FileManager.default.temporaryDirectory.appendingPathComponent("TicketsParking", isDirectory: true)

    override func load() {
        // Drop temporary imports left unfinished if the app was closed.
        try? FileManager.default.removeItem(at: folder)
    }

    @objc func pick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.pending == nil, let presenter = self.bridge?.viewController else {
                call.reject("El selector de fotos está ocupado.")
                return
            }
            self.pending = call
            var config = PHPickerConfiguration(photoLibrary: .shared())
            config.filter = .images
            config.selectionLimit = 0
            config.preferredAssetRepresentationMode = .compatible
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            picker.modalPresentationStyle = .pageSheet
            picker.presentationController?.delegate = self
            picker.view.accessibilityIdentifier = "parking-photo-picker"
            presenter.present(picker, animated: true)
        }
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        pending?.resolve(["items": []])
        pending = nil
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        guard let call = pending else { return }
        pending = nil
        picker.dismiss(animated: true) {
            guard !results.isEmpty else {
                call.resolve(["items": []])
                return
            }
            self.importPhotos(results, call: call)
        }
    }

    private func importPhotos(_ results: [PHPickerResult], call: CAPPluginCall) {
        let batch = UUID().uuidString
        let directory = folder.appendingPathComponent(batch, isDirectory: true)
        Task {
            do {
                // The picker itself needs no photo library permission. Only ask after selection,
                // when the library date can fill in missing screenshot metadata.
                let access = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
                let canReadDates = access == .authorized || access == .limited
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                let formatter = DateFormatter()
                formatter.locale = Locale(identifier: "en_US_POSIX")
                formatter.calendar = Calendar(identifier: .gregorian)
                formatter.timeZone = .current
                formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
                var items: [[String: String]] = []
                for (index, result) in results.enumerated() {
                    let provider = result.itemProvider
                    let name = provider.suggestedName ?? "Captura \(index + 1)"
                    do {
                        let url = try await copyImage(provider, to: directory)
                        var item = ["name": name, "url": url.absoluteString]
                        if canReadDates, let id = result.assetIdentifier,
                           let date = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject?.creationDate {
                            item["stamp"] = formatter.string(from: date)
                        }
                        items.append(item)
                    } catch {
                        items.append(["name": name, "error": "No se pudo descargar la imagen de Fotos."])
                    }
                }
                call.resolve(["batch": batch, "items": items])
            } catch {
                try? FileManager.default.removeItem(at: directory)
                call.reject("No se pudo preparar la selección.", nil, error)
            }
        }
    }

    private func copyImage(_ provider: NSItemProvider, to directory: URL) async throws -> URL {
        let type = provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .image) == true }
        guard let type else { throw CocoaError(.fileReadUnknown) }
        return try await withCheckedThrowingContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: type) { original, error in
                guard let original else {
                    continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
                    return
                }
                do {
                    let destination = directory.appendingPathComponent(UUID().uuidString)
                        .appendingPathExtension(original.pathExtension.isEmpty ? (UTType(type)?.preferredFilenameExtension ?? "jpg") : original.pathExtension)
                    // The picker may remove its file as soon as this callback returns.
                    try FileManager.default.copyItem(at: original, to: destination)
                    continuation.resume(returning: destination)
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    @objc func releaseBatch(_ call: CAPPluginCall) {
        guard let text = call.getString("batch"), let id = UUID(uuidString: text) else {
            call.reject("Selección desconocida.")
            return
        }
        try? FileManager.default.removeItem(at: folder.appendingPathComponent(id.uuidString))
        call.resolve()
    }
}
