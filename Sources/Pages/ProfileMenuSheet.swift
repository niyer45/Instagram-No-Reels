import UIKit

/// The own-profile menu as native Instagram shows it: a half-height sheet with a grabber and
/// grouped rows (#262626 on black in dark appearance): Settings and activity, Content filters,
/// and Sign out in red. Each row dismisses the sheet, then runs its action.
@MainActor
final class ProfileMenuSheet: UIViewController {
    struct Item {
        let title: String
        let symbol: String
        var destructive = false
        let action: () -> Void
    }

    private let items: [Item]

    /// Black in dark appearance, white in light (Instagram's sheet surfaces).
    private static let surface = UIColor { $0.userInterfaceStyle == .dark ? .black : .white }
    /// #262626 in dark appearance, #EFEFEF in light.
    private static let rowFill = UIColor { $0.userInterfaceStyle == .dark ? Theme.darkHairline : UIColor(white: 239 / 255, alpha: 1) }
    private static let rowPressed = UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.22, alpha: 1) : UIColor(white: 0.86, alpha: 1) }
    /// Instagram's destructive red (#ED4956).
    private static let destructive = UIColor(red: 237 / 255, green: 73 / 255, blue: 86 / 255, alpha: 1)

    init(items: [Item]) {
        self.items = items
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .pageSheet
        if let sheet = sheetPresentationController {
            sheet.detents = [.medium()]
            sheet.prefersGrabberVisible = true
            sheet.preferredCornerRadius = 16
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.surface
        let group = UIStackView()
        group.axis = .vertical
        group.spacing = 0
        group.backgroundColor = Self.rowFill
        group.layer.cornerRadius = 12
        group.layer.cornerCurve = .continuous
        group.clipsToBounds = true
        group.translatesAutoresizingMaskIntoConstraints = false
        for (index, item) in items.enumerated() {
            if index > 0 { group.addArrangedSubview(separator()) }
            group.addArrangedSubview(row(item))
        }
        view.addSubview(group)
        NSLayoutConstraint.activate([
            group.topAnchor.constraint(equalTo: view.topAnchor, constant: 32),
            group.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            group.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
        ])
    }

    private func row(_ item: Item) -> UIButton {
        var config = UIButton.Configuration.plain()
        var title = AttributedString(item.title)
        title.font = .systemFont(ofSize: 16, weight: .regular)
        config.attributedTitle = title
        config.image = UIImage(systemName: item.symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .regular))
        config.imagePlacement = .leading
        config.imagePadding = 14
        config.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16)
        config.baseForegroundColor = item.destructive ? Self.destructive : .label
        config.background.backgroundColor = .clear
        config.background.cornerRadius = 0
        let button = UIButton(configuration: config)
        button.contentHorizontalAlignment = .leading
        button.configurationUpdateHandler = { button in
            button.configuration?.background.backgroundColor = button.isHighlighted ? Self.rowPressed : .clear
        }
        button.heightAnchor.constraint(equalToConstant: 52).isActive = true
        button.accessibilityTraits.insert(.button)
        button.addAction(UIAction { [weak self] _ in
            Haptics.selection()
            let action = item.action
            self?.dismiss(animated: true, completion: action)
        }, for: .touchUpInside)
        return button
    }

    private func separator() -> UIView {
        let line = UIView()
        line.backgroundColor = UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 1, alpha: 0.08) : UIColor(white: 0, alpha: 0.08) }
        line.heightAnchor.constraint(equalToConstant: 0.5).isActive = true
        return line
    }
}
