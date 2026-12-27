import Capacitor
import SwiftUI

@main
struct TicketsApp: App {
    var body: some Scene {
        WindowGroup {
            TicketsScreen()
        }
    }
}

private struct TicketsScreen: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> TicketsController { TicketsController() }
    func updateUIViewController(_ controller: TicketsController, context: Context) {}
}

final class TicketsController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ParkingPhotos())
        bridge?.registerPluginInstance(TicketExport())
    }
}
