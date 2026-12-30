class_name WaitScreen
extends Screen
## Everything where the player only waits: connecting, entering a room, sharing it and the queue.

## Where the share button goes. It is HTML, because browsers only share right after a touch on the page.
const SHARE_RECT := Rect2(170, 200, 300, 48)

var _title: Label
var _code: Label
var _help: Label
var _cancel: Button


func _init() -> void:
	super()
	_title = _label(Rect2(20, 50, 600, 30), 20)
	_code = _label(Rect2(20, 80, 600, 64), 48, HORIZONTAL_ALIGNMENT_CENTER, GOLD)
	_help = _label(Rect2(20, 146, 600, 46), 15)
	_cancel = _button("cancel", Strings.CANCEL, Rect2(250, 270, 140, 40), func() -> void: asked.emit("leave", {}), false)


func refresh(bar: Bar, now: int) -> void:
	_code.text = ""
	_help.text = ""
	_cancel.visible = true
	match bar.screen():
		"connecting":
			_title.text = Strings.CONNECTING
			_cancel.visible = false
		"joining":
			_title.text = Strings.JOINING % bar.invite
		"room":
			_title.text = Strings.ROOM_TITLE % Strings.GAMES[bar.room["game"]]
			_code.text = bar.room["code"]
			_help.text = Strings.ROOM_HELP
		"queue":
			_title.text = Strings.QUEUE_TITLE % Strings.GAMES[bar.queue["game"]]
			var left := ceili((bar.queue["bot_at"] - now) / 1000.0)
			_help.text = Strings.QUEUE_BOT % left if left > 0 else Strings.QUEUE_BOT_NOW
