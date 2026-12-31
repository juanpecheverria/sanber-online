class_name GearScreen
extends Screen
## Where to play pool and what with. Winning opens the rest.

const CARD := Vector2(148, 124)
const GAP := 8.0
## Of the card, for the drawing. The texts go below.
const PICTURE := Rect2(39, 8, 70, 38)

var _wins: Label
## By kind and id: {button, name, first, second}.
var _cards := {"table": {}, "tool": {}}
var _chosen := {}


func _init() -> void:
	super()
	_label(Rect2(12, 6, 400, 34), 20, HORIZONTAL_ALIGNMENT_LEFT, GOLD).text = Strings.GEAR_TITLE
	_wins = _label(Rect2(428, 6, 200, 34), 14, HORIZONTAL_ALIGNMENT_RIGHT)
	_row("table", PoolTable.TABLES, Strings.TABLES, 44)
	_row("tool", PoolTable.CUES, Strings.CUES, 176)
	_button("gear_done", Strings.DONE, Rect2(240, 310, 160, 42), func() -> void: asked.emit("close_gear", {}))


func _row(kind: String, all: Dictionary, texts: Dictionary, top: float) -> void:
	for i in all.size():
		var id: String = all.keys()[i]
		var at := Vector2(12 + i * (CARD.x + GAP), top)
		var button := _button("%s_%s" % [kind, id], "", Rect2(at, CARD), func() -> void: asked.emit("choose_gear", {"kind": kind, "id": id}))
		for state: String in ["normal", "pressed", "disabled"]:
			button.add_theme_stylebox_override(state, StyleBoxEmpty.new())
		var light := StyleBoxFlat.new()
		light.bg_color = Color(CREAM, 0.08)
		button.add_theme_stylebox_override("hover", light)
		var name_label := _label(Rect2(at + Vector2(2, 50), Vector2(CARD.x - 4, 20)), 14)
		name_label.text = texts[id][0]
		var lines: Array[Label] = []
		for line in 2:
			lines.append(_label(Rect2(at + Vector2(2, 74 + line * 18), Vector2(CARD.x - 4, 18)), 11, HORIZONTAL_ALIGNMENT_CENTER, DIM))
		_cards[kind][id] = {"button": button, "name": name_label, "lines": lines, "texts": texts[id], "wins": all[id]["wins"]}


func refresh(bar: Bar, _now: int) -> void:
	_chosen = bar.open_gear()
	_wins.text = Strings.wins(bar.pool_wins)
	for kind: String in _cards:
		for card: Dictionary in _cards[kind].values():
			var is_open: bool = bar.pool_wins >= card["wins"]
			card["button"].disabled = not is_open
			card["name"].add_theme_color_override("font_color", CREAM if is_open else DIM)
			card["lines"][0].text = card["texts"][1] if is_open else Strings.OPENS_WITH
			card["lines"][1].text = card["texts"][2] if is_open else Strings.wins(card["wins"])
	queue_redraw()


## Placeholders until the final art.
func _draw() -> void:
	for kind: String in _cards:
		for id: String in _cards[kind]:
			var button: Button = _cards[kind][id]["button"]
			var is_chosen: bool = _chosen.get(kind) == id
			var rect := Rect2(button.position, CARD)
			draw_rect(rect, Color(0.13, 0.11, 0.2))
			draw_rect(rect, GOLD if is_chosen else WOOD, false, 3 if is_chosen else 1)
			var picture := Rect2(rect.position + PICTURE.position, PICTURE.size)
			var shade := 0.6 if button.disabled else 0.0
			if kind == "table":
				_draw_table(picture, id, shade)
			else:
				_draw_cue(picture, id, shade)


func _draw_table(at: Rect2, id: String, shade: float) -> void:
	draw_rect(at.grow(4), WOOD.darkened(shade))
	draw_rect(at, PoolScreen.CLOTHS[id].darkened(shade))
	# The difference is small on the real table: here it is exaggerated.
	var size: float = 5.0 * PoolTable.TABLES[id]["pockets"] ** 2.5
	for x in 3:
		for y in 2:
			draw_circle(at.position + Vector2(x * at.size.x / 2, y * at.size.y), size, PoolScreen.HOLE)


func _draw_cue(at: Rect2, id: String, shade: float) -> void:
	var tip := Vector2(at.end.x + 12, at.position.y + 4)
	var end := Vector2(at.position.x - 12, at.end.y - 4)
	PoolScreen.draw_stick(self, tip, end, id, shade)
