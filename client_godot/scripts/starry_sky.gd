class_name StarrySky
## The starry sky. web/shell.html draws the same one while the game loads: the numbers here have to match those there.

const COUNT := 1200
const SEED := 1970
## What is drawn, in game coordinates: more than the game area, for windows that are not exactly its size.
const AREA := Rect2i(-640, -540, 1920, 1440)

static var _stars: Array[Vector3i] = []


## Position, and brightness in thousandths.
static func stars() -> Array[Vector3i]:
	if _stars.is_empty():
		var n := SEED
		for i in COUNT:
			var star := Vector3i.ZERO
			for axis: Array in [[0, AREA.position.x, AREA.size.x], [1, AREA.position.y, AREA.size.y], [2, 350, 650]]:
				n = (n * 16807) % 2147483647
				star[axis[0]] = axis[1] + n % int(axis[2])
			_stars.append(star)
	return _stars
