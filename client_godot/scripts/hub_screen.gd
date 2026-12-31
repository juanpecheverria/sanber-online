class_name HubScreen
extends Screen
## The bar: the tables, and how to sit at one.

const GAMES: Array[String] = ["coin", "pool", "pingpong"]
## The rest are shown, but cannot be played yet.
const OPEN: Array[String] = ["coin", "pool"]
const CARD := Vector2(196, 196)

var _name: Label
var _counts := {}


func _init() -> void:
	super()
	_label(Rect2(12, 10, 300, 34), 26, HORIZONTAL_ALIGNMENT_LEFT, GOLD).text = Strings.BAR
	_name = _label(Rect2(300, 10, 180, 34), 15, HORIZONTAL_ALIGNMENT_RIGHT)
	_button("name", Strings.CHANGE_NAME, Rect2(490, 8, 138, 38), func() -> void: asked.emit("ask_name", {}), false)
	for i in GAMES.size():
		_card(GAMES[i], Vector2(12 + i * (CARD.x + 14), 62))
	_button("gear", Strings.GEAR, Rect2(222, 270, CARD.x, 40), func() -> void: asked.emit("open_gear", {}), false)
	_button("code", Strings.HAVE_CODE, Rect2(432, 270, CARD.x, 40), func() -> void: asked.emit("ask_code", {}), false)


func _card(game: String, at: Vector2) -> void:
	_label(Rect2(at + Vector2(0, 52), Vector2(CARD.x, 24)), 18).text = Strings.GAMES[game]
	var counts := _label(Rect2(at + Vector2(0, 74), Vector2(CARD.x, 20)), 12, HORIZONTAL_ALIGNMENT_CENTER, DIM)
	if game not in OPEN:
		counts.text = Strings.SOON
		return
	_counts[game] = counts
	_button("friend_%s" % game, Strings.WITH_FRIEND, Rect2(at + Vector2(12, 100), Vector2(172, 40)),
		func() -> void: asked.emit("CREATE_ROOM", {"game": game}))
	_button("quick_%s" % game, Strings.QUICK, Rect2(at + Vector2(12, 146), Vector2(172, 40)),
		func() -> void: asked.emit("JOIN_QUEUE", {"game": game}), false)


func refresh(bar: Bar, _now: int) -> void:
	_name.text = bar.user_name
	for game: String in _counts:
		var count: Dictionary = bar.counts.get(game, {})
		_counts[game].text = Strings.COUNTS % [int(count.get("playing", 0)), int(count.get("queued", 0))]


## Placeholders until the final art.
func _draw() -> void:
	for i in GAMES.size():
		var at := Vector2(12 + i * (CARD.x + 14), 62)
		draw_rect(Rect2(at, CARD), Color(0.13, 0.11, 0.2))
		draw_rect(Rect2(at, CARD), GOLD if GAMES[i] in OPEN else WOOD, false, 2)
		var middle := at + Vector2(CARD.x / 2, 30)
		match GAMES[i]:
			"coin":
				draw_circle(middle, 16, GOLD)
				draw_circle(middle, 11, GOLD.darkened(0.2))
			"pool":
				draw_rect(Rect2(middle - Vector2(34, 17), Vector2(68, 34)), WOOD)
				draw_rect(Rect2(middle - Vector2(29, 12), Vector2(58, 24)), Color("2f7d4f"))
				draw_circle(middle, 3, CREAM)
			"pingpong":
				draw_rect(Rect2(middle - Vector2(34, 17), Vector2(68, 34)), Color("2d5fa8"))
				draw_rect(Rect2(middle - Vector2(1, 20), Vector2(2, 40)), CREAM)
