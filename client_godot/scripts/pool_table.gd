class_name PoolTable
## The pool table in metres, only to draw and aim. What happens in a shot is decided by the server.

## The same as in server/src/settings.ts. A server test compares them.
const LENGTH := 1.98
const WIDTH := 0.99
const RADIUS := 0.028575
const CORNER_RADIUS := 0.055
const SIDE_RADIUS := 0.05
const SIDE_DEPTH := 0.025
## As the server allows: lets a ball touch another or a cushion.
const SLACK := 0.000001


## Each one as (x, y, radius).
static func pockets() -> Array[Vector3]:
	return [
		Vector3(0, 0, CORNER_RADIUS), Vector3(LENGTH / 2, -SIDE_DEPTH, SIDE_RADIUS), Vector3(LENGTH, 0, CORNER_RADIUS),
		Vector3(0, WIDTH, CORNER_RADIUS), Vector3(LENGTH / 2, WIDTH + SIDE_DEPTH, SIDE_RADIUS), Vector3(LENGTH, WIDTH, CORNER_RADIUS),
	]


## From the server's {x, y}, or null when the ball is not on the table.
static func points(balls: Array) -> Array:
	return balls.map(func(b: Variant) -> Variant: return Vector2(b["x"], b["y"]) if b != null else null)


## Where a ball was, given its path as [ms, x, y] each time it changed.
static func along(path: Array, ms: float) -> Vector2:
	for i in path.size():
		if ms < path[i][0]:
			var to := Vector2(path[i][1], path[i][2])
			if i == 0:
				return to
			var from: Array = path[i - 1]
			return Vector2(from[1], from[2]).lerp(to, (ms - from[0]) / (path[i][0] - from[0]))
	return Vector2(path[-1][1], path[-1][2])


## Every ball in the middle of a shot. The ones that never move are where they were before.
static func during(shot: Dictionary, before: Array, ms: float) -> Array:
	var balls := points(before)
	for id in balls.size():
		if not shot["keyframes"][id].is_empty():
			balls[id] = along(shot["keyframes"][id], ms)
	for event: Dictionary in shot["events"]:
		if event["type"] == "pocket" and ms >= event["at"]:
			balls[int(event["ball"])] = null
	return balls


## Where the cue ball would be on its first contact.
static func first_contact(balls: Array, direction: Vector2) -> Vector2:
	var cue: Vector2 = balls[0]
	var reach := INF
	if direction.x:
		reach = ((LENGTH - RADIUS if direction.x > 0 else RADIUS) - cue.x) / direction.x
	if direction.y:
		reach = minf(reach, ((WIDTH - RADIUS if direction.y > 0 else RADIUS) - cue.y) / direction.y)
	for id in range(1, balls.size()):
		if balls[id] == null:
			continue
		var to: Vector2 = balls[id] - cue
		var ahead := to.dot(direction)
		var aside := absf(to.cross(direction))
		if ahead > 0 and aside < 2 * RADIUS:
			reach = minf(reach, ahead - sqrt(4 * RADIUS * RADIUS - aside * aside))
	return cue + direction * maxf(0.0, reach)


static func inside(at: Vector2) -> Vector2:
	return at.clamp(Vector2(RADIUS, RADIUS), Vector2(LENGTH - RADIUS, WIDTH - RADIUS))


## Whether the cue ball can be left there.
static func is_free(balls: Array, at: Vector2) -> bool:
	if at.distance_to(inside(at)) > SLACK:
		return false
	for pocket in pockets():
		if at.distance_to(Vector2(pocket.x, pocket.y)) <= pocket.z:
			return false
	for id in range(1, balls.size()):
		if balls[id] != null and at.distance_to(balls[id]) < 2 * RADIUS:
			return false
	return true
