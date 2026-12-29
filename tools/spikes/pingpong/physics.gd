class_name Physics
## Pure ball physics in metres and seconds. x: right, y: up from the table, z: away from me.
## The near edge of the table is z = 0 and the far edge is z = LENGTH.
## spin.x: 1 topspin, -1 slice. spin.y: 1 curves to my right, -1 to my left.

const LENGTH := 2.74
const HALF_WIDTH := 0.7625
const NET_Z := LENGTH / 2.0
const NET_HEIGHT := 0.1525
const FLOOR := -0.76
const GRAVITY := 9.0
const TOP_GRAVITY := 0.45
const SIDE_ACCEL := 3.4
const BOUNCE := 0.86
const STEP := 1.0 / 240.0


class Ball:
	var pos := Vector3.ZERO
	var vel := Vector3.ZERO
	var spin := Vector2.ZERO


static func acceleration(spin: Vector2) -> Vector3:
	return Vector3(spin.y * SIDE_ACCEL, -GRAVITY * (1.0 + spin.x * TOP_GRAVITY), 0.0)


## Advances one STEP. Returns "bounce", "net", "floor" or "".
static func advance(ball: Ball) -> String:
	var before := ball.pos
	ball.vel += acceleration(ball.spin) * STEP
	ball.pos += ball.vel * STEP
	if (before.z - NET_Z) * (ball.pos.z - NET_Z) < 0.0 and ball.pos.y < NET_HEIGHT and ball.pos.y > 0.0 and absf(ball.pos.x) < HALF_WIDTH + 0.15:
		ball.pos.z = before.z
		ball.vel = Vector3(ball.vel.x * 0.2, 0.0, ball.vel.z * -0.08)
		ball.spin = Vector2.ZERO
		return "net"
	if before.y > 0.0 and ball.pos.y <= 0.0 and on_table(ball.pos):
		ball.pos.y = 0.001
		ball.vel.y = -ball.vel.y * BOUNCE * (1.0 + 0.2 * minf(ball.spin.x, 0.0))
		# Topspin kicks forward, slice brakes, side spin keeps pulling sideways.
		ball.vel.z *= 1.0 + (0.28 if ball.spin.x > 0.0 else 0.6) * ball.spin.x
		ball.vel.x += ball.spin.y * 0.5
		ball.spin *= 0.6
		return "bounce"
	if ball.pos.y < FLOOR:
		return "floor"
	return ""


static func on_table(pos: Vector3) -> bool:
	return absf(pos.x) <= HALF_WIDTH and pos.z >= 0.0 and pos.z <= LENGTH


## Launch velocity that lands on `target` (x, z) after `time` seconds.
static func launch(from: Vector3, target: Vector2, time: float, spin: Vector2) -> Vector3:
	return (Vector3(target.x, 0.0, target.y) - from - 0.5 * acceleration(spin) * time * time) / time


static func net_clearance(from: Vector3, vel: Vector3, spin: Vector2) -> float:
	var t := (NET_Z - from.z) / vel.z
	return from.y + vel.y * t + 0.5 * acceleration(spin).y * t * t - NET_HEIGHT


## Turns a gesture into a shot. `swing` is in screen widths per second, y up.
## `push` is 1 to drive the ball forward, -1 to pull it short, 0 for a normal stroke.
## A soft downward gesture is also short, so touch screens do not need a button.
## `assist` from 0 to 1 pulls near misses back onto the table.
static func shot(from: Vector3, swing: Vector2, offset: float, pace: float, assist: float, push := 0) -> Dictionary:
	var speed := minf(swing.length(), 4.0)
	var power := clampf((speed - 0.5) / 2.5, 0.0, 1.0)
	var dir := swing.normalized() if power > 0.0 else Vector2.ZERO
	var strength := 0.35 + 0.65 * power if power > 0.0 else 0.0
	var spin := Vector2(dir.y * strength, signf(dir.x) * maxf(0.0, absf(dir.x) - 0.45) / 0.55 * strength)
	var short := push < 0 or (push == 0 and dir.y < -0.6 and power < 0.35)
	var raw := Vector2(
		from.x * 0.25 + offset * 0.35 + dir.x * (0.25 + 0.6 * power) * signf(power),
		1.95 + 1.15 * power - 0.45 * maxf(spin.x, 0.0) + 0.15 * maxf(-spin.x, 0.0))
	if short:
		spin.x = -0.75
		raw.y = 1.68
	elif push > 0:
		spin.x *= 0.6
		raw.y = 2.35 + 0.3 * power
	var safe := Vector2(clampf(raw.x, -0.66, 0.66), clampf(raw.y, 1.65, 2.6))
	var target := raw.lerp(safe, assist)
	var time := lerpf(0.70, 0.40, power) * (1.0 - 0.12 * spin.x) * pace
	if short:
		time = 0.6 * pace
	elif push > 0:
		time = lerpf(0.42, 0.33, power) * pace
	var vel := launch(from, target, time, spin)
	for i in roundi(assist * 14.0):
		if net_clearance(from, vel, spin) > 0.05:
			break
		time += 0.03
		vel = launch(from, target, time, spin)
	return {"vel": vel, "spin": spin, "power": power, "target": target, "short": short, "drive": push > 0}
