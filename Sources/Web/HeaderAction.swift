import Foundation

/// A web header control that native draws as a header button (Bridge.js `headerActions`): a thread's info and call
/// buttons, another profile's "…", New message's "Next". Only fixed kinds and Bridge.js's own ids cross the bridge;
/// a tap calls `window.__instagram.headerAction(id)`, which clicks the web control.
struct HeaderAction: Equatable, Decodable {
    enum Kind: String, Decodable, CaseIterable {
        case info, audioCall, videoCall, more, chat, next, done, save

        /// Text kinds are drawn as a word, the others as a glyph.
        var title: String? {
            switch self {
            case .chat: return "Chat"
            case .next: return "Next"
            case .done: return "Done"
            case .save: return "Save"
            case .info, .audioCall, .videoCall, .more: return nil
            }
        }

        var accessibilityLabel: String {
            switch self {
            case .info: return "Conversation information"
            case .audioCall: return "Audio call"
            case .videoCall: return "Video call"
            case .more: return "Options"
            case .chat, .next, .done, .save: return title ?? ""
            }
        }
    }

    let id: String
    let kind: Kind
    let disabled: Bool

    private enum CodingKeys: String, CodingKey { case id, kind, disabled }

    init(id: String, kind: Kind, disabled: Bool = false) {
        self.id = id
        self.kind = kind
        self.disabled = disabled
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        kind = try container.decode(Kind.self, forKey: .kind)
        disabled = try container.decodeIfPresent(Bool.self, forKey: .disabled) ?? false
    }

    /// Bridge.js ids: "h" and 1-6 digits.
    static func isValidID(_ id: String) -> Bool {
        id.count >= 2 && id.count <= 7 && id.first == "h" && id.dropFirst().allSatisfy { ("0"..."9").contains($0) }
    }

    /// At most four actions with valid, distinct ids.
    static func isValid(_ actions: [HeaderAction]) -> Bool {
        actions.count <= 4 && actions.allSatisfy { isValidID($0.id) } && Set(actions.map(\.id)).count == actions.count
    }

    /// The script a tap runs (the id is validated, so it is safe to embed).
    static func clickScript(for id: String) -> String? {
        guard isValidID(id) else { return nil }
        return "window.__instagram&&window.__instagram.headerAction(\"\(id)\")"
    }
}

/// An in-place web panel open over a page (Bridge.js `panel`): a thread's Details. Native titles its header with it and
/// closes the panel (Instagram's own back control) on back instead of popping the page. Fixed titles only.
enum PanelTitle: String, Decodable, CaseIterable {
    case details, nicknames, themes, members

    var text: String {
        switch self {
        case .details: return "Details"
        case .nicknames: return "Nicknames"
        case .themes: return "Themes"
        case .members: return "Members"
        }
    }
}
