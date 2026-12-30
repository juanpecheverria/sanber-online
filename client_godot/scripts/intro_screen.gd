class_name IntroScreen
extends Screen
## From the stars to inside the bar. It only covers the game: the connection goes on behind.
## Placeholder art: only the times and the movement are final.

## The player touched for the first time.
signal entered

enum Step { TITLE, MOVING, DONE }

const FULL_MS := 7000
## For whoever already came before, or arrives with an invitation.
const SHORT_MS := 2000
## Parts of the total: going down, getting closer to the door, and the light giving way to the bar.
const PAN_END := 0.55
const ZOOM_END := 0.85
const FALL := 360.0
const DOOR := Rect2(296, 230, 48, 80)
const ZOOM := 16.0
const LIGHT := Color("ffdf9e")
const WALL := Color("5c2f2a")
const STREET := Color("23202e")
const CITY := Color("151936")

var duration := FULL_MS
var _step := Step.TITLE
var _started_at := 0
var _now := 0
var _enter: Button


func _init() -> void:
	super()
	_enter = _button("enter", Strings.ENTER, Rect2(220, 262, 200, 44), func() -> void: pass)
	# Any touch and any key count, so the button is only drawn.
	_enter.mouse_filter = MOUSE_FILTER_IGNORE


func _input(event: InputEvent) -> void:
	if _step == Step.DONE:
		return
	if _is_touch(event):
		get_viewport().set_input_as_handled()
		touch(_now)


## Not the wheel, nor the keys used to change tab: whoever enters has to be looking.
func _is_touch(event: InputEvent) -> bool:
	if not event.is_pressed() or event.is_echo():
		return false
	if event is InputEventMouseButton:
		return event.button_index == MOUSE_BUTTON_LEFT
	if event is InputEventKey and not (event.ctrl_pressed or event.alt_pressed or event.meta_pressed):
		return event.unicode != 0 or event.keycode in [KEY_ENTER, KEY_KP_ENTER, KEY_ESCAPE]
	return false


## The first one enters, and the second one skips.
func touch(now: int) -> void:
	if _step == Step.TITLE:
		_step = Step.MOVING if duration > 0 else Step.DONE
		_started_at = now
		entered.emit()
	else:
		finish()


func finish() -> void:
	_step = Step.DONE


func is_waiting() -> bool:
	return _step == Step.TITLE


func is_done() -> bool:
	return _step == Step.DONE


## The bar already shows behind.
func is_opening() -> bool:
	return _step == Step.MOVING and _progress() >= ZOOM_END


func refresh(_bar: Bar, now: int) -> void:
	_now = now
	if _step == Step.MOVING and _progress() >= 1.0:
		finish()
	_enter.visible = is_waiting()
	queue_redraw()


func _progress() -> float:
	return float(_now - _started_at) / duration if _step == Step.MOVING else 0.0


func _draw() -> void:
	var progress := _progress()
	var area := Rect2(StarrySky.AREA)
	if progress >= ZOOM_END:
		draw_rect(area, Color(LIGHT, 1.0 - inverse_lerp(ZOOM_END, 1.0, progress)))
		return
	var fall := smoothstep(0.0, PAN_END, progress) * FALL
	draw_rect(area, NIGHT)
	# Whole pixels, or the stars would shiver.
	var far := roundf(fall * 0.25)
	var seen := Rect2(-global_position, get_viewport_rect().size)
	for star in StarrySky.stars():
		if seen.has_point(Vector2(star.x, star.y - far)):
			draw_rect(Rect2(star.x, star.y - far, 1, 1), Color(1, 1, 1, star.z / 1000.0))
	if fall == 0.0:
		return
	var closer := clampf(inverse_lerp(PAN_END, ZOOM_END, progress), 0.0, 1.0)
	var zoom := pow(ZOOM, closer)
	var door := DOOR.get_center()
	var origin := door.lerp(SIZE / 2.0, closer) - door * zoom
	_draw_city(origin, zoom, roundf((FALL - fall) * 0.6))
	_draw_street(origin, zoom, roundf(FALL - fall))
	draw_set_transform(Vector2.ZERO)
	draw_rect(area, Color(LIGHT, closer * closer))


func _draw_city(origin: Vector2, zoom: float, below: float) -> void:
	draw_set_transform(origin + Vector2(0, below) * zoom, 0.0, Vector2(zoom, zoom))
	for i in 30:
		var height := 90 + (i * 53) % 70
		draw_rect(Rect2(-640 + i * 64, 310 - height, 58, height + 600), CITY)


func _draw_street(origin: Vector2, zoom: float, below: float) -> void:
	draw_set_transform(origin + Vector2(0, below) * zoom, 0.0, Vector2(zoom, zoom))
	draw_rect(Rect2(-640, 310, 1920, 600), STREET)
	draw_rect(Rect2(-640, 310, 1920, 5), STREET.lightened(0.2))
	draw_rect(Rect2(140, 110, 360, 200), WALL)
	draw_rect(Rect2(132, 102, 376, 10), WALL.darkened(0.3))
	draw_rect(Rect2(190, 124, 260, 42), NIGHT)
	draw_rect(Rect2(190, 124, 260, 42), GOLD, false, 2)
	draw_string(get_theme_default_font(), Vector2(190, 155), Strings.BAR, HORIZONTAL_ALIGNMENT_CENTER, 260, 28, GOLD)
	for x: float in [170, 390]:
		draw_rect(Rect2(x, 206, 80, 60), WOOD)
		draw_rect(Rect2(x + 4, 210, 72, 52), LIGHT.darkened(0.2))
		draw_rect(Rect2(x + 38, 210, 4, 52), WOOD)
	draw_rect(DOOR.grow_individual(6, 6, 6, 0), WOOD)
	draw_rect(DOOR, LIGHT)
