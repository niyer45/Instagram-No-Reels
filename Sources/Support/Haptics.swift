import UIKit

/// Light haptics used by the shell: selection ticks on tab changes (native Instagram gives no haptic on a push).
@MainActor
enum Haptics {
    private static let selectionGenerator = UISelectionFeedbackGenerator()

    static func selection() { selectionGenerator.selectionChanged() }
}
