class_name Page
## What only the web page can do: the link, sharing and typing. See web/shell.html. Outside a browser it does nothing.

## The browser forgets a callback that nobody holds.
var _callback: JavaScriptObject
var _shared := ""


func invite() -> String:
	return str(_js().invite()) if _on() else ""


func clear_invite() -> void:
	if _on():
		_js().clearInvite()


func reduced_motion() -> bool:
	return _on() and bool(_js().reducedMotion())


## What failed in the page before this visit, only once.
func take_error() -> String:
	return str(_js().takeError()) if _on() else ""


## The last table and cue this browser chose, whatever they are.
func gear() -> Dictionary:
	var text := str(JavaScriptBridge.get_interface("barGear").read()) if _on() else ""
	var json := JSON.new()
	# Unlike parse_string, it says nothing when the text is empty or broken.
	return json.data if json.parse(text) == OK and json.data is Dictionary else {}


func save_gear(chosen: Dictionary) -> void:
	if _on():
		JavaScriptBridge.get_interface("barGear").save(JSON.stringify(chosen))


func ask(title: String, value: String, max_length: int, done: Callable) -> void:
	if not _on():
		return
	_callback = JavaScriptBridge.create_callback(func(args: Array) -> void: done.call(str(args[0])))
	_js().ask(title, value, max_length, _callback)


## Puts the share button over that part of the canvas, or takes it away when there is no code.
func share(code: String, rect := Rect2()) -> void:
	var wanted := "%s %s" % [code, rect]
	if not _on() or wanted == _shared:
		return
	_shared = wanted
	_js().share(code, rect.position.x, rect.position.y, rect.size.x, rect.size.y)


func stop(message: String) -> void:
	if _on():
		_js().stop(message)


func pixel_ratio() -> float:
	return float(JavaScriptBridge.get_interface("window").devicePixelRatio) if _on() else 1.0


func _on() -> bool:
	return OS.has_feature("web")


func _js() -> JavaScriptObject:
	return JavaScriptBridge.get_interface("barPage")
