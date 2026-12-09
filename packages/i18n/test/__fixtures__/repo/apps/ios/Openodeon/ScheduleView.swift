import SwiftUI

struct ScheduleView: View {
    let count: Int
    var body: some View {
        VStack {
            Text("app.schedule.title")
            Text("\(count)")
            Text(verbatim: "v1.0")
            Button("app.schedule.refresh") {}
        }
    }
}
