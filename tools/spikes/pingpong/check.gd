extends SceneTree
## Headless checks: godot --headless --path tools/spikes/pingpong -s check.gd

var _failed := 0


func _initialize() -> void:
	var from := Vector3(0.1, 0.3, -0.1)
	var flat := _first_bounce(from, Vector3(0, 2.2, 4.0), Vector2.ZERO)
	_check("topspin lands before flat", _first_bounce(from, Vector3(0, 2.2, 4.0), Vector2(1, 0)).z < flat.z)
	_check("slice lands after flat", _first_bounce(from, Vector3(0, 2.2, 4.0), Vector2(-1, 0)).z > flat.z)
	var right := _first_bounce(Vector3(0, 0.3, 0), Vector3(0, 2.2, 4.0), Vector2(0, 1)).x
	var left := _first_bounce(Vector3(0, 0.3, 0), Vector3(0, 2.2, 4.0), Vector2(0, -1)).x
	_check("side spin is symmetric", right > 0.05 and is_equal_approx(right, -left))

	var rng := RandomNumberGenerator.new()
	rng.seed = 7
	for assist: float in [0.0, 0.6, 1.0]:
		var good := 0
		for i in 2000:
			var swing := Vector2.from_angle(rng.randf_range(0.0, TAU)) * rng.randf_range(0.0, 4.0)
			var start := Vector3(rng.randf_range(-0.6, 0.6), rng.randf_range(0.08, 0.6), rng.randf_range(-0.3, 0.2))
			if _lands(start, Physics.shot(start, swing, 0.0, 1.0, assist)):
				good += 1
		print("random swings that land, assist %.1f: %d%%" % [assist, good / 20.0])
		if assist == 1.0:
			_check("full assist lands almost every swing", good > 1900)
	for swing: Array in [["block", Vector2.ZERO], ["soft up", Vector2(0, 1.2)], ["strong up", Vector2(0, 3)], ["down", Vector2(0, -1.5)], ["side", Vector2(1.5, 0.5)]]:
		var start := Vector3(0, 0.35, -0.1)
		var shot := Physics.shot(start, swing[1], 0.0, 1.0, 0.6)
		_check("%s lands with default assist" % swing[0], _lands(start, shot))
	print("CHECK: %s" % ("ok" if _failed == 0 else "%d failed" % _failed))
	quit(1 if _failed else 0)


func _check(what: String, ok: bool) -> void:
	print("%s %s" % ["OK   " if ok else "FAIL ", what])
	if not ok:
		_failed += 1


func _first_bounce(from: Vector3, vel: Vector3, spin: Vector2) -> Vector3:
	var ball := Physics.Ball.new()
	ball.pos = from
	ball.vel = vel
	ball.spin = spin
	while ball.pos.y > 0.0:
		ball.vel += Physics.acceleration(spin) * Physics.STEP
		ball.pos += ball.vel * Physics.STEP
	return ball.pos


func _lands(from: Vector3, shot: Dictionary) -> bool:
	var ball := Physics.Ball.new()
	ball.pos = from
	ball.vel = shot["vel"]
	ball.spin = shot["spin"]
	for i in 2000:
		match Physics.advance(ball):
			"bounce": return ball.pos.z > Physics.NET_Z
			"net", "floor": return false
	return false
