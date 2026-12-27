import XCTest

final class TicketsSmokeTests: XCTestCase {
    func testBundledAppOpensParkingPicker() throws {
        let app = XCUIApplication()
        app.launch()
        let parking = app.webViews.buttons["Elegir capturas de estacionamiento"]
        XCTAssertTrue(parking.waitForExistence(timeout: 30))
        for _ in 0..<5 where !parking.isHittable { app.swipeUp() }
        parking.tap()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let permission = springboard.alerts.firstMatch
        if permission.waitForExistence(timeout: 4) {
            let deny = permission.buttons["Don’t Allow"]
            if deny.exists { deny.tap() }
            else if permission.buttons["Don't Allow"].exists { permission.buttons["Don't Allow"].tap() }
            else { XCTFail("No se reconoció la solicitud de permiso de Fotos"); return }
        }
        let cancel = app.buttons["Cancel"].firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 15))
        cancel.tap()
        XCTAssertTrue(parking.waitForExistence(timeout: 5))
    }
}
