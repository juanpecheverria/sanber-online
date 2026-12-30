class_name TokenStore
## Remembers who the player is. Where it is saved is decided in web/shell.html.

var _token := ""


func read() -> String:
	if not _token and OS.has_feature("web"):
		_token = str(JavaScriptBridge.get_interface("barToken").read())
	return _token


## Kept in memory too: reconnecting has to work even if the browser blocks the storage.
func save(token: String) -> void:
	_token = token
	if OS.has_feature("web"):
		JavaScriptBridge.get_interface("barToken").save(token)
