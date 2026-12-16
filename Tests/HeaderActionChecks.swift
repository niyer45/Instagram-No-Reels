import Foundation

/// Checks for the header-action message (`HeaderAction`, Bridge.js `headerActions`), driven by a caller-supplied assertion closure.
enum HeaderActionChecks {
    static func run(_ check: (Bool, String) -> Void) {
        func decode(_ json: String) -> [HeaderAction]? {
            struct Body: Decodable { let actions: [HeaderAction] }
            return (try? JSONDecoder().decode(Body.self, from: Data(json.utf8)))?.actions
        }
        let parsed = decode(#"{"actions":[{"id":"h1","kind":"info","disabled":false},{"id":"h12","kind":"next","disabled":true},{"id":"h3","kind":"more"}]}"#)
        check(parsed?.map(\.kind) == [.info, .next, .more], "kinds decode in order")
        check(parsed?[1].disabled == true && parsed?[2].disabled == false, "disabled decodes, missing means enabled")
        check(parsed.map(HeaderAction.isValid) == true, "a valid list")
        check(decode(#"{"actions":[{"id":"h1","kind":"unfollow"}]}"#) == nil, "an unknown kind drops the message")
        check(!HeaderAction.isValid([HeaderAction(id: "h1", kind: .info), HeaderAction(id: "h1", kind: .more)]), "duplicate ids rejected")
        check(!HeaderAction.isValid((1...5).map { HeaderAction(id: "h\($0)", kind: .info) }), "more than four rejected")
        for bad in ["", "h", "x1", "h1a", "h1234567", "h\"", "h1);alert(1"] {
            check(!HeaderAction.isValidID(bad) && HeaderAction.clickScript(for: bad) == nil, "invalid id rejected: \(bad)")
        }
        check(HeaderAction.clickScript(for: "h7") == "window.__instagram&&window.__instagram.headerAction(\"h7\")", "click script embeds a valid id")
        check(HeaderAction.Kind.allCases.allSatisfy { !$0.accessibilityLabel.isEmpty }, "every kind has an accessibility label")
        check(HeaderAction.Kind.allCases.filter { $0.title != nil } == [.chat, .next, .done, .save], "text kinds are the words only")
        check(PanelTitle(rawValue: "details")?.text == "Details" && PanelTitle(rawValue: "Block") == nil, "panel titles are a fixed set")
        check(PanelTitle.allCases.allSatisfy { !$0.text.isEmpty }, "every panel title has text")
    }
}
