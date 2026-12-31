extends SceneTree
## Draws the game in each state, without a server, and saves everything in one image.
## Run it with: npm run shots -- [part of a name]

const SIZE := Vector2i(640, 360)
const GAP := 8
const COLUMNS := 3

## Time of the server examples, so every countdown is the same in each run.
const NOW := 5000

const MATCH := ["welcome", "match_found"]
const PLAYING := MATCH + ["state_update"]
## A pool match: the state "before" a break, the "shot" and the state "after" it.
const POOL := ["welcome", ["match_found", {"game": "pool", "seat": 0}]]
const POOL_BREAK := POOL + ["pool_before"]
const POOL_AFTER := POOL_BREAK + ["pool_shot", 9000]
const ENDED := PLAYING + [["game_over", {}]]

## Name, and what leads to that state, in order:
## a server example (from /protocol/examples), one with changes as [name, changes], ms that go by, "lost" for a cut, "touch",
## "spin" to open the selector of pool, or "roll" to watch a shot for a second.
## All but the intro start inside the bar.
const SHOTS := [
	["intro_title", ["welcome"]],
	["intro_street", ["welcome", "touch", 3800]],
	["intro_door", ["welcome", "touch", 5000]],
	["intro_opening", ["welcome", "lobby_state", "touch", 6500]],
	["connecting", []],
	["hub", ["welcome", "lobby_state"]],
	["hub_notice", ["welcome", "lobby_state", ["error", {"code": "ROOM_NOT_FOUND", "message": "Esa sala no existe o ya se cerró", "fatal": false}]]],
	["gear", ["welcome", "gear"]],
	["room", ["welcome", "room_state"]],
	["queue", ["welcome", "queue_status", 6000]],
	["match_waiting", MATCH + [["player_status", {"status": "hidden"}], 2000]],
	["match_my_turn", PLAYING + [["state_update", {"state": {"turn": 0, "score": [1, 0], "turn_ends_at": 15000}, "events": []}], 2000]],
	["match_flipping", PLAYING + [300]],
	["match_rival_turn", PLAYING + [2000]],
	["match_rival_cut", PLAYING + [["state_update", {"phase": "PAUSED"}], "player_status", 4000]],
	["match_i_was_cut", PLAYING + ["lost", 2000]],
	["match_won", ENDED + [["rematch_status", {"accepted": [false, true]}], 2000]],
	["match_lost_asked", PLAYING + [["game_over", {"winner": 1, "elo": {"before": 1200, "after": 1168}}], "rematch_status", 2000]],
	["match_left", PLAYING + [["game_over", {"reason": "left"}], ["rematch_status", {"open": false}], 2000]],
	["pool_my_break", POOL_BREAK],
	["pool_choosing_spin", POOL_BREAK + ["spin"]],
	["pool_other_gear", POOL_BREAK + ["pool_worn"]],
	["pool_tournament", POOL_BREAK + ["pool_tournament"]],
	["pool_rolling", POOL_BREAK + ["pool_shot", "roll"]],
	["pool_rival_turn", POOL_AFTER],
	["pool_ball_in_hand", POOL_AFTER + ["pool_foul"]],
	["pool_banner", POOL_AFTER + ["pool_foul", "roll"]],
	["pool_won", POOL_AFTER + [["game_over", {"reason": "eight", "wins": 6}], ["rematch_status", {"accepted": [false, true]}]]],
	["old_version", ["error"]],
]

var _now := NOW


## Swallows what the game says.
class DeafSocket:
	func connect_to_url(_url: String) -> int: return OK
	func send_text(_raw: String) -> void: pass


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var args := OS.get_cmdline_user_args()
	var folder := args[0]
	var filter := args[1] if args.size() > 1 else ""
	root.size = SIZE
	var images: Array[Image] = []
	for shot: Array in SHOTS:
		if filter and not (shot[0] as String).contains(filter):
			continue
		var image := await _draw_state(shot[1], (shot[0] as String).begins_with("intro"))
		image.save_png(folder.path_join("%s.png" % shot[0]))
		images.append(image)
		print("SHOT %s" % shot[0])
	if not images.is_empty():
		_sheet(images).save_png(folder.path_join("all.png"))
	quit()


func _draw_state(steps: Array, with_intro: bool) -> Image:
	_now = NOW
	var game: Node = load("res://scenes/main.tscn").instantiate()
	var net: Net = game.get_node("Net")
	game.clock = func() -> int: return _now
	net.clock = game.clock
	net.open_socket = func() -> Object: return DeafSocket.new()
	root.add_child(game)
	# Messages come from the examples, never from a server that happens to be running.
	net.set_process(false)
	if not with_intro:
		game._intro.finish()
	for step: Variant in steps:
		if step is int:
			_now += step
		elif step is String and step == "lost":
			net.lost.emit()
		elif step is String and step == "spin":
			# The first frame of a turn puts it back in the centre.
			for i in 2:
				await process_frame
			game._screens["pool"]._is_choosing = true
			game._screens["pool"]._spin = Vector2(0.3, -0.25)
		elif step is String and step == "gear":
			game.bar.is_choosing_gear = true
			game.bar.gear = {"table": "house", "tool": "breaker"}
		elif step is String and step == "roll":
			for i in 60:
				_now += 16
				await process_frame
		elif step is String and step == "touch":
			game._intro.touch(_now)
		elif step is String and (step as String).begins_with("pool"):
			net._receive(_example("state_update", _pool(step)))
		elif step is Array:
			net._receive(_example(step[0], step[1]))
		else:
			net._receive(_example(step, {}))
	for i in 3:
		await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	game.free()
	return image


func _pool(step: String) -> Dictionary:
	var steps: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://test/pool_shot.json"))
	if steps.has(step):
		return steps[step]
	# The same break on another table.
	var other: Dictionary = steps["pool_before"]
	other["state"].merge({"table": step.trim_prefix("pool_"), "cues": ["breaker", "bar"]}, true)
	return other


func _example(name: String, changes: Dictionary) -> Dictionary:
	var path := ProjectSettings.globalize_path("res://").path_join("../protocol/examples/server.%s.json" % name)
	var message := Protocol.decode(FileAccess.get_file_as_string(path))
	if message.is_empty():
		push_error("Invalid example: %s" % name)
		return {}
	message["d"].merge(changes, true)
	return message


func _sheet(images: Array[Image]) -> Image:
	var columns := mini(COLUMNS, images.size())
	var rows := ceili(images.size() / float(columns))
	var cell := images[0].get_size() + Vector2i(GAP, GAP)
	var sheet := Image.create_empty(columns * cell.x - GAP, rows * cell.y - GAP, false, Image.FORMAT_RGB8)
	sheet.fill(Color.MAGENTA)
	for i in images.size():
		var image := images[i]
		image.convert(Image.FORMAT_RGB8)
		sheet.blit_rect(image, Rect2i(Vector2i.ZERO, image.get_size()), Vector2i(i % columns, i / columns) * cell)
	return sheet
