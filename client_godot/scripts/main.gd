extends Node2D
## Joins the connection, what we know (Bar) and the screens.

const WALL := Color("1c1326")
const PLANK := Color("241930")
const FLOOR := Color("2e1c1a")
## The same request again within this time is a double touch.
const REPEAT_MS := 800
const LOCAL_URL := "ws://127.0.0.1:8080"
const NAME_LENGTH := 16
const CODE_LENGTH := 5

var bar := Bar.new()
var clock := func() -> int: return Time.get_ticks_msec()

var _page := Page.new()
var _screens := {}
var _intro := IntroScreen.new()
var _window_size := Vector2i.ZERO
var _asked := []
var _asked_at := -REPEAT_MS
var _online := false
var _stopped := ""
var _dev_version := ""
var _published := ""
var _test_state := {"status": "connecting", "rtt": -1, "view": [0, 0]}

@onready var _net: Net = $Net
@onready var _notice: Label = $Notice
@onready var _build: Label = $Build


func _ready() -> void:
	_center_game()
	var waiting := WaitScreen.new()
	_screens = {"hub": HubScreen.new(), "gear": GearScreen.new(), "match": MatchScreen.new(), "pool": PoolScreen.new(), "connecting": waiting, "joining": waiting, "room": waiting, "queue": waiting, "intro": _intro}
	# Each one goes behind the previous, so the intro covers them all.
	for screen: Screen in [_intro, _screens["hub"], _screens["gear"], _screens["match"], _screens["pool"], waiting]:
		screen.asked.connect(_on_asked)
		add_child(screen)
		move_child(screen, 0)
	bar.invite = _page.invite()
	bar.gear = _page.gear()
	if _page.reduced_motion():
		_intro.duration = 0
		_screens["pool"].is_calm = true
	elif bar.invite or _net.tokens.read():
		_intro.duration = IntroScreen.SHORT_MS
	_intro.entered.connect(_on_entered)
	_net.welcomed.connect(_on_welcomed)
	_net.received.connect(_on_received)
	_net.rtt_measured.connect(func(ms: int) -> void: _test_state["rtt"] = ms)
	_net.lost.connect(_on_lost)
	_net.stopped.connect(_on_stopped)
	_net.start(_server_url(), str(ProjectSettings.get_setting("application/config/version")))


## The scenery goes on past the game area, instead of black bars. web/shell.html computes the same for its sky.
func _fill_screen() -> void:
	var window := get_window()
	if DisplayServer.is_touchscreen_available():
		# Phones: uneven pixels are better than a small picture.
		window.content_scale_aspect = Window.CONTENT_SCALE_ASPECT_EXPAND
		window.content_scale_stretch = Window.CONTENT_SCALE_STRETCH_FRACTIONAL
		return
	# Whole scales leave bars even when asked to expand, so the view is made as big as the window.
	var fit := Vector2(window.size) / Screen.SIZE
	var wanted := Vector2i(Vector2(window.size) / maxf(1.0, floorf(minf(fit.x, fit.y)))).max(Vector2i(Screen.SIZE))
	if window.content_scale_size != wanted:
		window.content_scale_size = wanted


func _center_game() -> void:
	_window_size = get_window().size
	_fill_screen()
	var view := get_viewport_rect().size
	position = ((view - Screen.SIZE) / 2.0).floor()
	_test_state["view"] = [view.x, view.y]
	queue_redraw()


## Inside the bar. Placeholder until the final art.
func _draw() -> void:
	var area := Rect2(StarrySky.AREA)
	draw_rect(area, WALL)
	for x in range(int(area.position.x), int(area.end.x), 40):
		draw_rect(Rect2(x, area.position.y, 1, area.size.y), PLANK)
	draw_rect(Rect2(area.position.x, 336, area.size.x, area.end.y - 336), FLOOR)
	draw_rect(Rect2(area.position.x, 336, area.size.x, 2), FLOOR.lightened(0.15))


func _screen_name() -> String:
	return bar.screen() if _intro.is_done() else "intro"


func _current() -> Screen:
	return _screens["pool"] if bar.table and bar.table.game == "pool" else _screens[bar.screen()]


func _process(_delta: float) -> void:
	# With whole scales, Godot does not tell when only the window changes.
	if get_window().size != _window_size:
		_center_game()
	var now: int = clock.call()
	_intro.refresh(bar, now)
	var current := _current()
	var inside := _intro.is_done() or _intro.is_opening()
	for screen: Screen in _screens.values():
		screen.visible = inside and screen == current
	_intro.visible = not _intro.is_done()
	current.refresh(bar, now)
	_notice.text = _notice_text(now)
	if _dev_version:
		_build.text = Strings.DEV % [_dev_version, _test_state["rtt"]]
	if _screen_name() == "room" and _online:
		_page.share(bar.room["code"], _on_page(Rect2(position + WaitScreen.SHARE_RECT.position, WaitScreen.SHARE_RECT.size)))
	else:
		_page.share("")
	_publish()


func _notice_text(now: int) -> String:
	if _stopped:
		return _stopped
	if not _online and bar.user_id:
		return Strings.RECONNECTING
	return bar.notice if now < bar.notice_until else ""


## From game coordinates to CSS pixels.
func _on_page(rect: Rect2) -> Rect2:
	var on_window := get_viewport().get_screen_transform() * rect
	var ratio := _page.pixel_ratio()
	return Rect2(on_window.position / ratio, on_window.size / ratio)


func _server_url() -> String:
	if not OS.has_feature("web"):
		return LOCAL_URL
	var origin := str(JavaScriptBridge.get_interface("location").origin)
	return origin.replace("http", "ws")


func _on_welcomed(data: Dictionary) -> void:
	_online = true
	_test_state["status"] = "welcome"
	if data["env"] == "development":
		_dev_version = data["version"]
	var problem := _page.take_error()
	if problem:
		_net.send("CLIENT_ERROR", {"code": "page", "message": problem})
	# Reloading in the middle of something goes straight back to it: the clock may be running.
	if data["place"] != "hub":
		_intro.finish()
	_on_received("WELCOME", data)
	# The link was used and its match is gone: reloading must not try to enter again.
	if data["place"] == "hub" and not bar.invite:
		_page.clear_invite()


func _on_received(type: String, data: Dictionary) -> void:
	var had_invite := bar.invite != ""
	for answer: Array in bar.apply(type, data, clock.call()):
		# Until the first touch nobody is looking, and the time of a turn would run.
		if answer[0] != "JOIN_ROOM" or not _intro.is_waiting():
			_net.send(answer[0], answer[1])
	# The link keeps the code until it is of no use, in case the page is opened in another browser.
	if had_invite and not bar.invite and not bar.table:
		_page.clear_invite()


func _on_entered() -> void:
	if bar.invite:
		_net.send("JOIN_ROOM", bar.with_gear({"code": bar.invite}))


func _on_lost() -> void:
	_online = false
	_test_state["status"] = "lost"


func _on_stopped(message: String) -> void:
	_online = false
	_stopped = message
	_test_state["status"] = "stopped"
	_page.stop(message)


func _on_asked(type: String, data: Dictionary) -> void:
	match type:
		"ask_name":
			_page.ask(Strings.ASK_NAME, bar.user_name, NAME_LENGTH, func(text: String) -> void: _net.send("SET_NAME", {"name": text}))
		"ask_code":
			_page.ask(Strings.ASK_CODE, "", CODE_LENGTH, _join)
		"leave":
			_leave()
		"open_gear":
			bar.is_choosing_gear = true
		"close_gear":
			bar.is_choosing_gear = false
		"choose_gear":
			bar.gear = bar.open_gear().merged({data["kind"]: data["id"]}, true)
			_page.save_gear(bar.gear)
		_:
			if type in ["CREATE_ROOM", "JOIN_QUEUE"]:
				data = bar.with_gear(data)
			var now: int = clock.call()
			if _asked == [type, data] and now - _asked_at < REPEAT_MS:
				return
			_asked = [type, data]
			_asked_at = now
			bar.leaving = false
			_net.send(type, data)


func _join(text: String) -> void:
	if not _online:
		return
	bar.invite = text.strip_edges().to_upper()
	bar.leaving = false
	if bar.invite:
		_net.send("JOIN_ROOM", bar.with_gear({"code": bar.invite}))


func _leave() -> void:
	# Without a connection the server would not find out, and we would come back to the same place.
	if not _online:
		return
	if bar.table:
		_net.send("LEAVE_MATCH", {"match_id": bar.table.id})
	elif bar.room:
		_net.send("LEAVE_ROOM")
	elif bar.queue:
		_net.send("LEAVE_QUEUE")
	_asked = []
	bar.leave()
	_page.clear_invite()


## Test hook. Debug builds only: release exports never expose it.
func _publish() -> void:
	if not OS.is_debug_build() or not OS.has_feature("web"):
		return
	var buttons := {}
	var current := _current() if _intro.is_done() else _intro
	for button: Button in current.find_children("*", "Button", true, false):
		if button.visible and not button.disabled:
			var center := _on_page(button.get_global_rect()).get_center()
			buttons[button.name] = [center.x, center.y]
	_test_state.merge({
		"user": bar.user_id, "name": bar.user_name, "screen": _screen_name(), "notice": _notice.text, "buttons": buttons, "pool": current.report(_on_page) if bar.table else {},
		"code": bar.room.get("code", ""), "match": bar.table.id if bar.table else "", "seat": bar.table.seat if bar.table else -1,
		"over": bar.table.over if bar.table else {}, "phase": bar.table.phase if bar.table else "",
	}, true)
	var text := JSON.stringify(_test_state)
	if text != _published:
		_published = text
		JavaScriptBridge.get_interface("window").__barTest = text
