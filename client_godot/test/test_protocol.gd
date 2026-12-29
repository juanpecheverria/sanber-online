extends GutTest
## Loads the same examples as the server tests.


func _examples(prefix: String) -> Dictionary:
	var dir := ProjectSettings.globalize_path("res://").path_join("../protocol/examples")
	var found := {}
	for file in DirAccess.get_files_at(dir):
		if file.begins_with(prefix):
			found[file] = FileAccess.get_file_as_string(dir.path_join(file))
	return found


func test_decodes_every_server_example() -> void:
	var examples := _examples("server.")
	assert_eq(examples.size(), Protocol.SERVER_FIELDS.size(), "one example per server message")
	for file: String in examples:
		assert_false(Protocol.decode(examples[file]).is_empty(), file)


func test_encodes_like_every_client_example() -> void:
	var examples := _examples("client.")
	assert_eq(examples.size(), 11)
	for file: String in examples:
		var expected: Dictionary = JSON.parse_string(examples[file])
		var raw := Protocol.encode(expected["t"], int(expected["seq"]), expected["d"])
		assert_eq_deep(JSON.parse_string(raw), expected)


func test_rejects_invalid_messages() -> void:
	for raw: String in ["{broken", "[]", "{}", '{"v":1,"t":"NOPE","seq":1,"d":{}}', '{"v":1,"t":"WELCOME","seq":1,"d":{}}', '{"v":2,"t":"HEARTBEAT","seq":1,"d":{"client_time":1,"server_time":1}}']:
		assert_true(Protocol.decode(raw).is_empty(), raw)


func test_optional_fields_can_be_missing_but_not_wrong() -> void:
	var raw := '{"v":1,"t":"GAME_OVER","seq":1,"d":{"match_id":"a","reason":"left"%s}}'
	assert_false(Protocol.decode(raw % "").is_empty())
	assert_true(Protocol.decode(raw % ',"winner":"yo"').is_empty())


func test_understands_errors_from_a_newer_server() -> void:
	var newer := '{"v":2,"t":"ERROR","seq":1,"d":{"code":"UNSUPPORTED_VERSION","message":"Hay una versión nueva, recargá","fatal":true}}'
	assert_eq(Protocol.decode(newer).get("d", {}).get("message", ""), "Hay una versión nueva, recargá")


func test_integers_stay_integers_on_the_wire() -> void:
	assert_string_contains(Protocol.encode("HEARTBEAT", 7, {"client_time": 1500}), '"seq":7')
