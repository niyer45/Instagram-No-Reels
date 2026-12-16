import Foundation

#if DEBUG
/// DEBUG-only milestones of one page's first document, in ms since the page controller was created (first occurrence of
/// each). WebPageViewController writes them with Diagnostics.pageTiming once the skeleton has gone.
@MainActor
final class PageTiming {
    let start = Date()
    private(set) var marks: [String: Int] = [:]
    var written = false

    func mark(_ name: String) {
        guard !written, marks[name] == nil else { return }
        marks[name] = Int((Date().timeIntervalSince(start) * 1000).rounded())
    }
}
#endif
