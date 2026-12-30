class_name Screen
extends Control
## Base of every screen: a 640x360 area that redraws itself from the Bar.

## Something the player wants: a message for the server, or one of the names in main.gd.
signal asked(type: String, data: Dictionary)

const SIZE := Vector2(640, 360)
const GOLD := Color("f2b84b")
const CREAM := Color("f4ecd8")
const NIGHT := Color("0b0e24")
const WOOD := Color("4a2c22")
const DIM := Color("9a93a8")


func _init() -> void:
	size = SIZE
	mouse_filter = MOUSE_FILTER_IGNORE


## Called on every frame while it is visible.
func refresh(_bar: Bar, _now: int) -> void:
	pass


## For the browser tests: what they need to know besides the buttons. `on_page` turns a Rect2 into CSS pixels.
func report(_on_page: Callable) -> Dictionary:
	return {}


func _label(rect: Rect2, font_size := 16, align := HORIZONTAL_ALIGNMENT_CENTER, color := CREAM) -> Label:
	var label := Label.new()
	label.position = rect.position
	label.size = rect.size
	label.horizontal_alignment = align
	label.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	label.clip_text = true
	label.add_theme_font_size_override("font_size", font_size)
	label.add_theme_color_override("font_color", color)
	add_child(label)
	return label


## The id is how the browser tests find it.
func _button(id: String, text: String, rect: Rect2, action: Callable, primary := true) -> Button:
	var button := Button.new()
	button.name = id
	button.text = text
	button.position = rect.position
	button.size = rect.size
	button.focus_mode = FOCUS_NONE
	for state: String in ["normal", "hover", "pressed", "disabled"]:
		var box := StyleBoxFlat.new()
		box.bg_color = GOLD if primary else WOOD
		if state == "hover":
			box.bg_color = box.bg_color.lightened(0.15)
		elif state == "pressed":
			box.bg_color = box.bg_color.darkened(0.2)
		elif state == "disabled":
			box.bg_color = Color(0.2, 0.2, 0.3)
		button.add_theme_stylebox_override(state, box)
		button.add_theme_color_override("font_%scolor" % ("" if state == "normal" else state + "_"), DIM if state == "disabled" else NIGHT if primary else CREAM)
	button.add_theme_font_size_override("font_size", 15)
	button.pressed.connect(action)
	add_child(button)
	return button
