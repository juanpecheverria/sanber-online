class_name Strings
## Every text the player can read, except the ones in web/shell.html and the server's warnings.

const BAR := "San Bernardo"
const GAMES := {"coin": "Cara o ceca", "pool": "Pool", "pingpong": "Ping Pong"}
const SOON := "Próximamente"
const COUNTS := "%d jugando · %d esperando"
const WITH_FRIEND := "Con un amigo"
const QUICK := "Partida rápida"
const HAVE_CODE := "Tengo un código"
const GEAR := "Mesa y palo"
const GEAR_TITLE := "Pool: elegí mesa y palo"
const DONE := "Listo"
const OPENS_WITH := "Se abre con"
## The name, and what makes each one different.
const TABLES := {
	"back": ["La del fondo", "Bocas grandes", "Paño normal"], "house": ["San Bernardo", "Bocas normales", "Paño normal"],
	"worn": ["Paño gastado", "Bocas chicas", "Paño lento"], "tournament": ["Torneo", "Bocas muy chicas", "Paño rápido"],
}
const CUES := {
	"bar": ["Del bar", "Fuerza normal", "Algo de efecto"], "light": ["Liviano", "Poca fuerza", "Bastante efecto"],
	"breaker": ["Rompedor", "Mucha fuerza", "Poco efecto"], "master": ["De autor", "Mucho efecto", "Línea de tiro corta"],
}
const CUE := "Palo: %s"
const OPENED := "¡Abriste: %s!"
const CHANGE_NAME := "Cambiar nombre"
const ASK_NAME := "¿Cómo te llamás? De 3 a 16 letras o números"
const ASK_CODE := "Código de la sala"

const ENTER := "Tocá para entrar"
const ROOM_GONE := "Tu sala se cerró. Creá otra y pasá el link nuevo"
const CONNECTING := "Conectando con el bar..."
const RECONNECTING := "Se cortó la conexión. Volviendo a entrar..."
const DEV := "DEV %s · %d ms"
const JOINING := "Entrando a la sala %s..."

const ROOM_TITLE := "Sala de %s"
const ROOM_HELP := "Pasale el link a tu amigo.\nArranca sola cuando entra."
const QUEUE_TITLE := "Buscando rival para %s"
const QUEUE_BOT := "Si no aparece nadie, en %d s jugás con un bot"
const QUEUE_BOT_NOW := "Ya casi..."
const CANCEL := "Cancelar"

const MATCH_CODE := "Partida %s"
const YOU := "%s (vos)"
const RIVAL := "%s · %d"
const BOT := "%s · BOT"
const HEADS := "Cara"
const TAILS := "Ceca"
const FIRST_TO := "Gana el primero que acierta 3"
const STARTING := "Arranca la partida..."
const WAITING_RIVAL := "Esperando a que vuelva %s"
const RIVAL_CUT := "%s perdió la conexión. Tiene %d s para volver"
const PAUSED := "Partida en pausa"
const YOUR_TURN := "Te toca: ¿cara o ceca?  %d s"
const RIVAL_TURN := "Le toca a %s  %d s"
const I_CALL := "Dijiste %s..."
const RIVAL_CALLS := "%s dice %s..."
const I_HIT := "Salió %s. ¡Acertaste!"
const I_MISS := "Salió %s. No acertaste"
const RIVAL_HIT := "Salió %s. %s acertó"
const RIVAL_MISS := "Salió %s. %s no acertó"
const OPEN_TABLE := "Mesa abierta"
const POOL_TURN := "Te toca  %d s"
const MY_SHOT := "Tu tiro..."
const RIVAL_SHOT := "Tira %s..."
const BALLS_ROLLING := "Las bolas todavía se mueven..."
const BALL_IN_HAND := "Arrastrá la blanca adonde quieras y tirá"
const HOW_TO_MOUSE := "Apuntá, mantené el clic, llevá el mouse hacia atrás y soltá. Efecto: clic derecho"
const HOW_TO_TOUCH := "Arrastrá para apuntar. Para tirar, llevá el palo hacia atrás (o bajá la barra) y soltá"
const POWER := "FUERZA"
const SPIN_HELP := "Dónde pega el taco: arriba sigue, abajo vuelve, a los costados cambia el rebote"
const BANNER_MINE := "Te toca"
const BANNER_RIVAL := "Le toca a %s"
const BANNER_FOUL := "¡Falta! %s"
const MY_FOUL := {
	"scratch": "Falta: metiste la blanca", "no_hit": "Falta: no tocaste ninguna bola",
	"wrong_ball": "Falta: tocaste primero una que no era tuya", "timeout": "Se te acabó el tiempo",
}
const RIVAL_FOUL := {
	"scratch": "Falta: tu rival metió la blanca", "no_hit": "Falta: tu rival no tocó ninguna bola",
	"wrong_ball": "Falta: tu rival tocó primero una que no era suya", "timeout": "A tu rival se le acabó el tiempo",
}
const LEAVE := "Abandonar"
const LEAVE_SURE := "¿Seguro?"
const LEAVE_WAITING := "Salir"

const REMATCH := "Revancha"
const TO_BAR := "Volver al bar"
const RIVAL_WANTS := "%s quiere la revancha"
const ASKED_REMATCH := "Esperando que %s acepte"
const NO_REMATCH := "Ya no hay revancha"
const MATCH_GONE := "La partida se perdió con el corte"
const ELO := "Elo %d → %d"
const WON := "Ganaste"
const LOST := "Perdiste"
const VOID := "Partida anulada"
const MISSED := "Tu última partida: %s"

const WHY_WON := {
	"eight": "Metiste la 8", "eight_foul": "Tu rival metió la 8 con falta", "eight_early": "Tu rival metió la 8 antes de tiempo",
	"timeouts": "Tu rival dejó pasar sus turnos", "left": "Tu rival abandonó",
	"disconnect": "Tu rival no volvió", "too_many_disconnects": "Tu rival se cortó demasiadas veces",
}
const WHY_LOST := {
	"eight": "Tu rival metió la 8", "eight_foul": "Metiste la 8 con falta", "eight_early": "Metiste la 8 antes de tiempo",
	"timeouts": "Dejaste pasar tus turnos", "left": "Abandonaste",
	"disconnect": "No volviste a tiempo", "too_many_disconnects": "Te cortaste demasiadas veces",
}
const WHY_VOID := {
	"restart": "El servidor se reinició", "seat_taken": "Otra persona entró en tu lugar",
	"no_show": "No estaban los dos", "both_disconnected": "Se cortaron los dos",
	"left": "Tu rival se fue antes de empezar", "disconnect": "Se cortó antes de empezar",
	"too_many_disconnects": "Se cortó antes de empezar",
}


static func wins(count: int) -> String:
	return "1 victoria" if count == 1 else "%d victorias" % count


static func side(id: String) -> String:
	return HEADS if id == "heads" else TAILS


static func outcome(over: Dictionary, seat: int) -> String:
	if not over.has("winner"):
		return VOID
	return WON if int(over["winner"]) == seat else LOST


static func why(over: Dictionary, seat: int) -> String:
	var reasons := WHY_VOID
	if over.has("winner"):
		reasons = WHY_WON if int(over["winner"]) == seat else WHY_LOST
	return reasons.get(over["reason"], "")


static func elo(over: Dictionary) -> String:
	return ELO % [int(over["elo"]["before"]), int(over["elo"]["after"])] if over.has("elo") else ""


static func result(over: Dictionary, seat: int) -> String:
	return ". ".join([outcome(over, seat), why(over, seat), elo(over)].filter(func(s: String) -> bool: return s != ""))


## For a match we no longer have at hand. After reloading the seat is unknown (-1), but the Elo says who won.
static func missed_result(over: Dictionary, seat: int) -> String:
	if seat < 0 and over.has("winner"):
		if not over.has("elo"):
			return MISSED % "terminó"
		var won: bool = over["elo"]["after"] > over["elo"]["before"]
		seat = int(over["winner"]) if won else 1 - int(over["winner"])
	return MISSED % result(over, seat)
