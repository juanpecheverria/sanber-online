class_name Protocol
## Client side of /protocol. The shared JSON examples keep both sides in sync.

const VERSION := 1

const SERVER_FIELDS := {
	"WELCOME": {"user": TYPE_DICTIONARY, "server_time": TYPE_FLOAT, "env": TYPE_STRING, "version": TYPE_STRING, "place": TYPE_STRING, "wins": TYPE_ARRAY},
	"NAME_SET": {"name": TYPE_STRING},
	"LOBBY_STATE": {"tables": TYPE_ARRAY},
	"QUEUE_STATUS": {"game": TYPE_STRING, "state": TYPE_STRING},
	"ROOM_STATE": {"code": TYPE_STRING, "game": TYPE_STRING, "players": TYPE_ARRAY},
	"MATCH_FOUND": {"match_id": TYPE_STRING, "game": TYPE_STRING, "seat": TYPE_FLOAT, "opponent": TYPE_DICTIONARY},
	"STATE_UPDATE": {"match_id": TYPE_STRING, "phase": TYPE_STRING, "match_time": TYPE_FLOAT, "server_time": TYPE_FLOAT, "state": TYPE_DICTIONARY, "events": TYPE_ARRAY},
	"PLAYER_STATUS": {"match_id": TYPE_STRING, "seat": TYPE_FLOAT, "status": TYPE_STRING},
	"GAME_OVER": {"match_id": TYPE_STRING, "reason": TYPE_STRING},
	"REMATCH_STATUS": {"match_id": TYPE_STRING, "accepted": TYPE_ARRAY, "open": TYPE_BOOL},
	"HEARTBEAT": {"client_time": TYPE_FLOAT, "server_time": TYPE_FLOAT},
	"ERROR": {"code": TYPE_STRING, "message": TYPE_STRING, "fatal": TYPE_BOOL},
}
## These can be missing, but never have another type.
const OPTIONAL_FIELDS := {
	"WELCOME": {"token": TYPE_STRING},
	"QUEUE_STATUS": {"bot_at": TYPE_FLOAT},
	"PLAYER_STATUS": {"grace_until": TYPE_FLOAT},
	"GAME_OVER": {"winner": TYPE_FLOAT, "elo": TYPE_DICTIONARY, "wins": TYPE_FLOAT},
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
	var optional: Dictionary = OPTIONAL_FIELDS.get(type, {})
	for key: String in optional:
		if msg["d"].has(key) and typeof(msg["d"][key]) != optional[key]:
			return {}
	return msg
