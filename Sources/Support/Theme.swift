import UIKit
import Combine

/// Native surface colours, mirrored from the page background reported by the bridge `theme`
/// message so headers, tab bar, skeletons and web views share one surface colour.
@MainActor
final class Theme: ObservableObject {
    /// The native app's dark surface, pure black (#000), used until a page reports its own. NativeSkin.css
    /// forces the website's surface to black as well, so the sampled colour normally agrees with it.
    static let instagramDark = UIColor.black
    /// The native app's dark separator (#262626).
    static let darkHairline = UIColor(red: 38 / 255, green: 38 / 255, blue: 38 / 255, alpha: 1)
    /// v2: v1 may hold the website's old #0C1014, which would tint the first frames until a page reports.
    private static let storageKey = "theme.background.v2"

    /// The current surface colour. Observe it through `changes`: a `@Published` publisher fires in
    /// `willSet`, so observers that read `background`, `hairline` or `interfaceStyle` saw the old colour.
    private(set) var background: UIColor { didSet { changed.send() } }
    private let changed = PassthroughSubject<Void, Never>()
    /// Fires once on subscription and after every change, when `background` already holds the new colour.
    var changes: AnyPublisher<Void, Never> { changed.prepend(()).eraseToAnyPublisher() }

    init(defaults: UserDefaults = .standard) {
        if let rgb = defaults.array(forKey: Self.storageKey) as? [Double], let color = Self.color(rgb) {
            background = color
        } else {
            background = Self.instagramDark
        }
    }

    /// Whether the current surface is dark; drives the window's interface style.
    var isDark: Bool { Self.luminance(background) < 0.5 }
    var interfaceStyle: UIUserInterfaceStyle { isDark ? .dark : .light }
    /// Hairline separators (tab bar top border, header bottom border).
    var hairline: UIColor { isDark ? Self.darkHairline : UIColor(white: 0, alpha: 0.12) }

    /// The appearance web content renders in (`prefers-color-scheme`): the app's, as the window scene
    /// reports it (Info.plist `UIUserInterfaceStyle` is Dark; without that key it is the system's),
    /// never `interfaceStyle`. The scene's traits are not affected by the window's override. The window follows the sampled page colour; if web views
    /// inherited that, a light sample (Meta's login page, say) would make Instagram render light,
    /// which is sampled again, and the app would stay light. Dark until the scene reports.
    private(set) var webStyle: UIUserInterfaceStyle = .dark

    func setSystemStyle(_ style: UIUserInterfaceStyle) {
        guard style != .unspecified, style != webStyle else { return }
        webStyle = style
        changed.send()
    }

    func update(rgb: [Double], defaults: UserDefaults = .standard) {
        guard let color = Self.color(rgb), !color.isEqual(background) else { return }
        background = color
        defaults.set(rgb, forKey: Self.storageKey)
    }

    private static func color(_ rgb: [Double]) -> UIColor? {
        guard rgb.count == 3, rgb.allSatisfy({ $0.isFinite && (0...255).contains($0) }) else { return nil }
        return UIColor(red: rgb[0] / 255, green: rgb[1] / 255, blue: rgb[2] / 255, alpha: 1)
    }

    private static func luminance(_ color: UIColor) -> CGFloat {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        color.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue
    }
}
