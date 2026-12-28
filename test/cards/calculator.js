const keys = ["C", "±", "%", "÷", "7", "8", "9", "×", "4", "5", "6", "−", "1", "2", "3", "+", "0", ".", "⌫", "="];
const counts = { "÷": (a, b) => a / b, "×": (a, b) => a * b, "−": (a, b) => a - b, "+": (a, b) => a + b };
const tidy = (n) => (Number.isFinite(n) ? String(Number(n.toPrecision(12))) : "错误");

export default {
	title: "计算器",
	icon: "plus.forwardslash.minus",
	local: { shown: "0", before: null, sign: null, fresh: true },
	view: ({ local }) => Card([
		Text({ text: local.shown, style: "display", align: "trailing" }),
		Grid({ columns: 4, children: keys.map((key) => Button({ title: key, style: key === "=" ? "prominent" : "glass", on: key === local.sign && local.fresh, tap: ["press", key] })) }),
	]),
	actions: {
		press: ({ local }, key) => {
			if (key === "C" || local.shown === "错误") return void Object.assign(local, { shown: /^\d$/.test(key) ? key : "0", before: null, sign: null, fresh: !/^\d$/.test(key) });
			if (key === "±") return void (local.shown = tidy(-Number(local.shown)));
			if (key === "%") return void (local.shown = tidy(Number(local.shown) / 100));
			if (key === "⌫") return void (local.shown = local.shown.length > 1 ? local.shown.slice(0, -1) : "0");
			if (/^[\d.]$/.test(key)) {
				if (local.fresh) Object.assign(local, { shown: key === "." ? "0." : key, fresh: false });
				else if (key !== "." || !local.shown.includes(".")) local.shown = local.shown === "0" && key !== "." ? key : local.shown + key;
				return;
			}
			if (local.sign !== null && !local.fresh) local.shown = tidy(counts[local.sign](local.before, Number(local.shown)));
			Object.assign(local, key === "=" ? { before: null, sign: null, fresh: true } : { before: Number(local.shown), sign: key, fresh: true });
		},
	},
};
