import XCTest

final class TicketsSmokeTests: XCTestCase {
    func testBundledAppOpensParkingPicker() throws {
        let app = XCUIApplication()
        app.launch()
        let parking = app.webViews.buttons["Elegir capturas de estacionamiento"]
        XCTAssertTrue(parking.waitForExistence(timeout: 30))
        for _ in 0..<6 {
            if parking.isHittable && parking.frame.midY < app.frame.maxY - 90 { break }
            app.webViews.firstMatch.swipeUp()
        }
        parking.tap()
        let picker = app.descendants(matching: .any)["parking-photo-picker"].firstMatch
        let close = app.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "Close", "Cancelar", "Cerrar"])).firstMatch
        guard picker.waitForExistence(timeout: 12) || close.waitForExistence(timeout: 8) else {
            XCTFail("El selector de Fotos no apareció. " + app.debugDescription)
            return
        }
        if close.exists { close.tap() }
        else {
            let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12))
            top.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
        }
        let ready = NSPredicate(format: "isEnabled == YES AND isHittable == YES")
        expectation(for: ready, evaluatedWith: parking)
        waitForExpectations(timeout: 12)
    }
}
