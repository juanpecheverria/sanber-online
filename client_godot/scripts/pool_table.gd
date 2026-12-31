class_name PoolTable
## The pool table in metres, only to draw and aim. What happens in a shot is decided by the server.

## The same as in server/src/settings.ts. A server test compares them.
const LENGTH := 1.98
const WIDTH := 0.99
const RADIUS := 0.028575
const CORNER_RADIUS := 0.055
const SIDE_RADIUS := 0.05
const SIDE_DEPTH := 0.025
## However big, a side pocket stays this far from a ball that runs along the cushion.
const SIDE_CLEAR := 0.001
## From the easiest to the hardest: the size of the pockets against the ones above, and the wins that open it.
const TABLES := {
	"back": {"pockets": 1.12, "wins": 0},
	"house": {"pockets": 1, "wins": 2},
	"worn": {"pockets": 0.9, "wins": 5},
	"tournament": {"pockets": 0.82, "wins": 10},
}
## `tip` is how far from the centre it can hit, in radii.
const CUES := {
	"bar": {"tip": 0.3, "wins": 0},
	"light": {"tip": 0.4, "wins": 1},
	"breaker": {"tip": 0.2, "wins": 3},
	"master": {"tip": 0.5, "wins": 6},
}
const FIRST_TABLE := "back"
const FIRST_CUE := "bar"
## As the server allows: lets a ball touch another or a cushion.
const SLACK := 0.000001
const PATCH_POINTS := 16
const SLIVER := 0.2


## Each one as (x, y, radius).
static func pockets(table: String) -> Array[Vector3]:
	var corner: float = CORNER_RADIUS * TABLES[table]["pockets"]
	var side := minf(SIDE_RADIUS * TABLES[table]["pockets"], SIDE_DEPTH + RADIUS - SIDE_CLEAR)
	return [
		Vector3(0, 0, corner), Vector3(LENGTH / 2, -SIDE_DEPTH, side), Vector3(LENGTH, 0, corner),
		Vector3(0, WIDTH, corner), Vector3(LENGTH / 2, WIDTH + SIDE_DEPTH, side), Vector3(LENGTH, WIDTH, corner),
	]


## From the server's {x, y}, or null when the ball is not on the table.
static func points(balls: Array) -> Array:
	return balls.map(func(b: Variant) -> Variant: return Vector2(b["x"], b["y"]) if b != null else null)


## Where a ball was, given its path as [ms, x, y, and how it turns] each time it changed.
static func along(path: Array, ms: float) -> Vector2:
	for i in path.size():
		if ms < path[i][0]:
			var to := Vector2(path[i][1], path[i][2])
			if i == 0:
				return to
			var from: Array = path[i - 1]
			return Vector2(from[1], from[2]).lerp(to, (ms - from[0]) / (path[i][0] - from[0]))
	return Vector2(path[-1][1], path[-1][2])


## How a ball was turning, in radians per second, with z towards whoever looks.
static func turning(path: Array, ms: float) -> Vector3:
	for i in range(path.size() - 1, -1, -1):
		if ms >= path[i][0]:
			return Vector3(path[i][3], path[i][4], path[i][5])
	return Vector3.ZERO


## The balls going down a pocket, as {ball, at, left}: `left` goes from 1 to 0 in `duration` ms.
static func falling(shot: Dictionary, ms: float, duration: float) -> Array[Dictionary]:
	var balls: Array[Dictionary] = []
	for event: Dictionary in shot.get("events", []):
		if event["type"] != "pocket" or ms < event["at"] or ms >= event["at"] + duration:
			continue
		var gone: float = (ms - event["at"]) / duration
		# The middle of each pocket is in the same place on every table.
		var pocket := pockets(FIRST_TABLE)[int(event["pocket"])]
		var edge := along(shot["keyframes"][int(event["ball"])], ms)
		balls.append({"ball": int(event["ball"]), "at": edge.lerp(Vector2(pocket.x, pocket.y), gone), "left": 1.0 - gone})
	return balls


## What is seen of a round patch painted on a ball of radius 1, or nothing if it is behind.
## `axis` points to its middle, and `reach` is the angle to its border, under 90 degrees.
static func patch(axis: Vector3, reach: float) -> PackedVector2Array:
	# Barely past the edge it is a sliver of a fraction of a pixel, that cannot even be drawn.
	if reach - asin(clampf(-axis.z, -1.0, 1.0)) < SLIVER:
		return PackedVector2Array()
	var side := axis.cross(Vector3.RIGHT if absf(axis.x) < 0.7 else Vector3.UP).normalized()
	var up := axis.cross(side)
	var border: Array[Vector3] = []
	for i in PATCH_POINTS:
		var turn := TAU * i / PATCH_POINTS
		border.append(axis * cos(reach) + (side * cos(turn) + up * sin(turn)) * sin(reach))
	var start := -1
	var hidden := 0
	for i in PATCH_POINTS:
		if border[i].z < 0:
			hidden += 1
		elif border[i - 1].z < 0:
			start = i
	var seen := PackedVector2Array()
	for i in PATCH_POINTS - hidden:
		var point := border[(maxi(start, 0) + i) % PATCH_POINTS]
		seen.append(Vector2(point.x, point.y))
	if hidden:
		# The rest of the border is the edge of the ball.
		var from := seen[-1].angle()
		var turn := angle_difference(from, seen[0].angle())
		for i in range(0, 5):
			seen.append(Vector2.from_angle(from + turn * i / 4.0))
	return seen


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
static func is_free(balls: Array, at: Vector2, table: String) -> bool:
	if at.distance_to(inside(at)) > SLACK:
		return false
	for pocket in pockets(table):
		if at.distance_to(Vector2(pocket.x, pocket.y)) <= pocket.z:
			return false
	for id in range(1, balls.size()):
		if balls[id] != null and at.distance_to(balls[id]) < 2 * RADIUS:
			return false
	return true
