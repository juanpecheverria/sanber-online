extends SceneTree
## Draws the game in each state, without a server, and saves everything in one image.
## Run it with: npm run shots -- [part of a name]

const SIZE := Vector2i(640, 360)
const GAP := 8
const COLUMNS := 2

## Name, and the server examples (from /protocol/examples) that lead to that state.
const SHOTS := [
	["connecting", []],
	["connected", ["welcome", "heartbeat"]],
	["old_version", ["error"]],
]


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
		var image := await _draw_state(shot[1])
		image.save_png(folder.path_join("%s.png" % shot[0]))
		images.append(image)
		print("SHOT %s" % shot[0])
	if not images.is_empty():
		_sheet(images).save_png(folder.path_join("all.png"))
	quit()


func _draw_state(messages: Array) -> Image:
	var game: Node = load("res://scenes/main.tscn").instantiate()
	var net: Net = game.get_node("Net")
	root.add_child(game)
	# Messages come from the examples, never from a server that happens to be running.
	net.set_process(false)
	for name: String in messages:
		var path := ProjectSettings.globalize_path("res://").path_join("../protocol/examples/server.%s.json" % name)
		var message := Protocol.decode(FileAccess.get_file_as_string(path))
		if message.is_empty():
			push_error("Invalid example: %s" % name)
		net._receive(message)
		if name == "error":
			net.closed.emit()
	for i in 3:
		await process_frame
	await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	game.free()
	return image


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
