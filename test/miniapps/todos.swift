struct ContentView: View {
	@Shared var todos: [Todo] = []
	@Shared var goal = 5
	@State private var draft = ""

	var body: some View {
		VStack(alignment: .leading, spacing: 12) {
			Text("这周的待办").font(.title2.bold())
			ForEach($todos) { $todo in Toggle(todo.title, isOn: $todo.done) }
			TextField("加一项", text: $draft).onSubmit(add)
			Button("让 Pi 安排") { ask("把这几项安排到明天", data: todos) }
		}
		.padding()
	}
	func add() { todos.append(Todo(title: draft)); draft = "" }
}
struct Todo: Identifiable { var id = UUID(); var title: String; var done = false; var kind = Kind.home; var due: Date? }
enum Kind: String { case home, work = "w" }
