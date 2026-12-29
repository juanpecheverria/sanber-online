class_name Protocol
## Client side of /protocol. The shared JSON examples keep both sides in sync.

const VERSION := 1

const SERVER_FIELDS := {
	"WELCOME": {"server_time": TYPE_FLOAT, "env": TYPE_STRING, "version": TYPE_STRING},
	"HEARTBEAT": {"client_time": TYPE_FLOAT, "server_time": TYPE_FLOAT},
	"ERROR": {"code": TYPE_STRING, "message": TYPE_STRING, "fatal": TYPE_BOOL},
}


static func encode(type: String, seq: int, data: Dictionary) -> String:
	return JSON.stringify({"v": VERSION, "t": type, "seq": seq, "d": data})


## Returns the message, or an empty dictionary when it is not valid.
static func decode(raw: String) -> Dictionary:
	var json := JSON.new()
	if json.parse(raw) != OK or typeof(json.data) != TYPE_DICTIONARY:
		return {}
	var msg: Dictionary = json.data
	var type: Variant = msg.get("t")
	if typeof(type) != TYPE_STRING or not SERVER_FIELDS.has(type) or typeof(msg.get("d")) != TYPE_DICTIONARY:
		return {}
	var version: Variant = msg.get("v")
	# Errors are read in any version: that is how an old client learns it must reload.
	if typeof(version) != TYPE_FLOAT or (int(version) != VERSION and type != "ERROR"):
		return {}
	var fields: Dictionary = SERVER_FIELDS[type]
	for key: String in fields:
		if typeof(msg["d"].get(key)) != fields[key]:
			return {}
	return msg
