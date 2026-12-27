import Capacitor
import UIKit

@objc(TicketExport)
final class TicketExport: CAPPlugin, CAPBridgedPlugin {
    let identifier = "TicketExport"
    let jsName = "TicketExport"
    let pluginMethods: [CAPPluginMethod] = ["begin", "append", "share", "finish"].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent("TicketsExport", isDirectory: true)
    private let queue = DispatchQueue(label: "tickets.export")
    private var files: [String: URL] = [:]

    override func load() {
        try? FileManager.default.removeItem(at: root)
    }

    @objc func begin(_ call: CAPPluginCall) {
        queue.async {
            guard let name = call.getString("name"), !name.isEmpty, name == (name as NSString).lastPathComponent,
                  ["zip", "csv", "json"].contains((name as NSString).pathExtension.lowercased()) else {
                call.reject("Nombre de exportación inválido.")
                return
            }
            let id = UUID().uuidString
            let directory = self.root.appendingPathComponent(id, isDirectory: true)
            let url = directory.appendingPathComponent(name)
            do {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                try Data().write(to: url)
                self.files[id] = url
                call.resolve(["id": id])
            } catch {
                try? FileManager.default.removeItem(at: directory)
                call.reject("No se pudo crear el archivo.", nil, error)
            }
        }
    }

    @objc func append(_ call: CAPPluginCall) {
        queue.async {
            guard let id = call.getString("id"), let url = self.files[id],
                  let text = call.getString("data"), let data = Data(base64Encoded: text) else {
                call.reject("No se pudo leer la exportación.")
                return
            }
            do {
                let handle = try FileHandle(forWritingTo: url)
                defer { try? handle.close() }
                try handle.seekToEnd()
                try handle.write(contentsOf: data)
                call.resolve()
            } catch {
                call.reject("No se pudo escribir el archivo.", nil, error)
            }
        }
    }

    @objc func share(_ call: CAPPluginCall) {
        queue.async {
            guard let id = call.getString("id"), let file = self.files[id] else {
                call.reject("Exportación desconocida.")
                return
            }
            DispatchQueue.main.async {
                guard let presenter = self.bridge?.viewController, presenter.presentedViewController == nil else {
                    call.reject("No se pudo abrir Compartir.")
                    return
                }
                let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
                sheet.popoverPresentationController?.sourceView = presenter.view
                sheet.popoverPresentationController?.sourceRect = presenter.view.bounds
                sheet.completionWithItemsHandler = { _, _, _, error in
                    if let error { call.reject("No se pudo compartir el archivo.", nil, error) }
                    else { call.resolve() }
                }
                presenter.present(sheet, animated: true)
            }
        }
    }

    @objc func finish(_ call: CAPPluginCall) {
        queue.async {
            if let id = call.getString("id"), let file = self.files.removeValue(forKey: id) {
                try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
            }
            call.resolve()
        }
    }
}
