export default {
	title: "这周的待办",
	icon: "checklist",
	data: { lists: { todos: { name: "text", day: "date", done: "bool" } } },
	local: { part: "全部", name: "" },
	view: ({ lists, local }) => {
		const left = lists.todos.filter((todo) => !todo.done), shown = local.part === "全部" ? lists.todos : left;
		return Card([
			Text({ text: left.length === 0 ? "都做完了" : `还剩 ${left.length} 项`, tone: "quiet" }),
			Segments({ value: local.part, options: ["全部", "未完成"], set: "part" }),
			List({ empty: "没有待办", move: "move", children: shown.map((todo) => Row({ key: todo.id, title: todo.name, note: todo.day, check: todo.done, tap: ["toggle", todo.id], remove: ["remove", todo.id] })) }),
			Field({ value: local.name, hint: "添加待办", set: "name", submit: ["add"] }),
			left.length > 1 && Button({ title: "让 Pi 排个顺序", icon: "wand.and.stars", tap: ["sort"] }),
		]);
	},
	tile: ({ lists }) => ({ value: `还剩 ${lists.todos.filter((todo) => !todo.done).length} 项` }),
	actions: {
		toggle: ({ lists }, id) => { const todo = lists.todos.get(id); todo.done = !todo.done; },
		add: ({ lists, local, now }) => { if (local.name.trim() !== "") { lists.todos.add({ name: local.name.trim(), day: now.slice(0, 10), done: false }); local.name = ""; } },
		remove: ({ lists }, id) => lists.todos.delete(id),
		move: ({ lists }, id, before) => lists.todos.move(id, before),
		sort: ({ lists }) => ask("按紧急程度给待办重新排序", lists.todos.all().filter((todo) => !todo.done)),
	},
};
