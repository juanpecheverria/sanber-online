extends GutTest
## What the client understands from the server's messages.

var bar: Bar


func before_each() -> void:
	bar = Bar.new()


func _welcome(place := "hub", now := 0) -> Array:
	return bar.apply("WELCOME", {"user": {"id": "u", "name": "Ana"}, "server_time": 1_000_000 + now, "place": place, "wins": []}, now)


func _found(id := "m1", seat := 0, now := 0) -> void:
	bar.apply("MATCH_FOUND", {"match_id": id, "game": "coin", "seat": seat, "opponent": {"name": "Beto", "elo": 1200, "is_bot": false}}, now)


func _state(phase: String, turn: int, events := [], now := 0, id := "m1") -> void:
	bar.apply("STATE_UPDATE", {"match_id": id, "phase": phase, "match_time": 1000, "server_time": 1_000_000 + now, "events": events,
		"state": {"turn": turn, "score": [1, 0], "timeouts": [0, 0], "turn_ends_at": 16000}}, now)


func _error(code: String) -> void:
	bar.apply("ERROR", {"code": code, "message": "Aviso", "fatal": false}, 0)


func test_goes_from_connecting_to_the_end_of_a_match() -> void:
	assert_eq(bar.screen(), "connecting")
	_welcome()
	assert_eq(bar.screen(), "hub")
	bar.apply("ROOM_STATE", {"code": "ABCDE", "game": "coin", "players": ["Ana"]}, 0)
	assert_eq(bar.screen(), "room")
	_found()
	assert_eq(bar.screen(), "match")
	bar.apply("GAME_OVER", {"match_id": "m1", "winner": 0, "reason": "score"}, 0)
	assert_true(bar.table.can_rematch)
	_found("m2")
	assert_eq(bar.table.id, "m2")
	assert_true(bar.table.over.is_empty())


func test_the_invitation_waits_until_the_server_answers() -> void:
	bar.invite = "ABCDE"
	assert_eq(_welcome(), [["JOIN_ROOM", bar.with_gear({"code": "ABCDE"})]])
	assert_eq(bar.screen(), "joining")
	assert_eq(_welcome(), [["JOIN_ROOM", bar.with_gear({"code": "ABCDE"})]], "a cut before the answer asks again")
	_found()
	assert_eq(bar.screen(), "match")
	assert_eq(_welcome("match"), [], "already inside")


func test_a_bad_invitation_ends_in_the_hub_with_a_notice() -> void:
	bar.invite = "XXXXX"
	_welcome()
	_error("ROOM_NOT_FOUND")
	assert_eq(bar.screen(), "hub")
	assert_eq(bar.notice, "Aviso")


func test_a_bad_invitation_does_not_lose_your_own_room() -> void:
	bar.invite = "XXXXX"
	_welcome("room")
	bar.apply("ROOM_STATE", {"code": "ABCDE", "game": "coin", "players": ["Ana"]}, 0)
	_error("ROOM_NOT_FOUND")
	assert_eq(bar.screen(), "room")
	_error("ROOM_NOT_FOUND")
	assert_eq(bar.screen(), "hub", "this one was ours, and expired")


func test_a_cut_in_the_queue_goes_back_to_it() -> void:
	_welcome()
	bar.apply("QUEUE_STATUS", {"game": "coin", "state": "waiting", "bot_at": 1_020_000}, 0)
	assert_eq(bar.queue["bot_at"], 20_000, "in local time")
	assert_eq(_welcome(), [["JOIN_QUEUE", bar.with_gear({"game": "coin"})]])
	assert_eq(bar.screen(), "queue")
	bar.apply("QUEUE_STATUS", {"game": "coin", "state": "idle"}, 0)
	assert_eq(bar.screen(), "hub")


func test_a_match_that_ended_while_away_is_told_in_the_hub() -> void:
	_welcome()
	_found("m1", 1)
	_state("ACTIVE", 0)
	_welcome("hub")
	assert_eq(bar.notice, Strings.MATCH_GONE)
	bar.apply("GAME_OVER", {"match_id": "m1", "winner": 0, "reason": "disconnect"}, 0)
	assert_eq(bar.screen(), "hub")
	assert_string_contains(bar.notice, Strings.WHY_LOST["disconnect"])


func test_after_reloading_the_elo_says_who_won() -> void:
	_welcome()
	bar.apply("GAME_OVER", {"match_id": "x", "winner": 1, "reason": "disconnect", "elo": {"before": 1200, "after": 1168}}, 0)
	assert_string_contains(bar.notice, Strings.LOST)
	bar.apply("GAME_OVER", {"match_id": "x", "winner": 1, "reason": "disconnect", "elo": {"before": 1200, "after": 1232}}, 0)
	assert_string_contains(bar.notice, Strings.WON)


func test_leaving_a_match_tells_what_it_cost() -> void:
	_welcome()
	_found()
	bar.leave()
	assert_eq(bar.screen(), "hub")
	_state("FINISHED", 0)
	bar.apply("GAME_OVER", {"match_id": "m1", "winner": 1, "reason": "left", "elo": {"before": 1200, "after": 1168}}, 0)
	assert_string_contains(bar.notice, "1200 → 1168")
	assert_eq(bar.screen(), "hub")


func test_a_server_restart_explains_itself() -> void:
	_welcome()
	_found()
	bar.apply("GAME_OVER", {"match_id": "m1", "reason": "restart"}, 0)
	assert_false(bar.table.can_rematch)
	_welcome("hub")
	assert_string_contains(bar.notice, Strings.WHY_VOID["restart"])


func test_the_turn_clock_stops_in_a_pause() -> void:
	_welcome()
	_found()
	_state("ACTIVE", 0, [], 500)
	assert_eq(bar.table.ms_left(2500), 13_000)
	_state("PAUSED", 0, [], 2500)
	assert_eq(bar.table.ms_left(9000), 15_000)
	assert_false(bar.table.is_my_turn())


func test_a_state_read_late_does_not_give_time_back() -> void:
	_welcome()
	_found()
	bar.apply("STATE_UPDATE", {"match_id": "m1", "phase": "ACTIVE", "match_time": 1000, "server_time": 1_002_000, "events": [],
		"state": {"turn": 0, "score": [0, 0], "timeouts": [0, 0], "turn_ends_at": 16000}}, 12_000)
	assert_eq(bar.table.ms_left(12_000), 5000)
	# The same tab also reads an old heartbeat, which must not move the clock.
	bar.apply("HEARTBEAT", {"client_time": 2000, "server_time": 1_002_000}, 12_000)
	bar.apply("PLAYER_STATUS", {"match_id": "m1", "seat": 1, "status": "offline", "grace_until": 1_030_000}, 12_000)
	assert_eq(bar.table.grace_until, 30_000)


func test_leaving_also_leaves_a_match_that_was_on_its_way() -> void:
	_welcome()
	bar.apply("ROOM_STATE", {"code": "ABCDE", "game": "coin", "players": ["Ana"]}, 0)
	bar.leave()
	var found := {"match_id": "m2", "game": "coin", "seat": 0, "opponent": {"name": "Beto", "elo": 1200, "is_bot": false}}
	assert_eq(bar.apply("MATCH_FOUND", found, 0), [["LEAVE_MATCH", {"match_id": "m2"}]])
	assert_eq(bar.screen(), "hub")
	_welcome("match")
	_found("m3")
	assert_eq(bar.screen(), "match", "after reconnecting, the server decides")


func test_a_room_that_closed_while_away_explains_itself() -> void:
	_welcome()
	bar.apply("ROOM_STATE", {"code": "ABCDE", "game": "coin", "players": ["Ana"]}, 0)
	_welcome("hub")
	assert_eq(bar.notice, Strings.ROOM_GONE)


func test_the_score_waits_for_the_coin() -> void:
	_welcome()
	_found()
	_state("ACTIVE", 1, [{"type": "flip", "seat": 0, "picked": "heads", "side": "heads", "hit": true}], 1000)
	assert_eq(bar.table.score_of(0, 1100), 0)
	assert_eq(bar.table.score_of(0, 1000 + Bar.FLIP_MS), 1)
	# The same state again, as when reconnecting, throws nothing.
	_state("ACTIVE", 1, [], 5000)
	assert_false(bar.table.is_flipping(5000))
	_found("m1", 0, 5000)
	assert_false(bar.table.flip.is_empty())


func test_only_the_rival_presence_matters() -> void:
	_welcome()
	_found()
	bar.apply("PLAYER_STATUS", {"match_id": "m1", "seat": 0, "status": "offline"}, 0)
	assert_eq(bar.table.rival_status, "online")
	bar.apply("PLAYER_STATUS", {"match_id": "m1", "seat": 1, "status": "offline", "grace_until": 1_030_000}, 0)
	assert_eq(bar.table.grace_until, 30_000)
	bar.apply("PLAYER_STATUS", {"match_id": "otra", "seat": 1, "status": "online"}, 0)
	assert_eq(bar.table.rival_status, "offline")


func test_every_way_to_end_has_a_text() -> void:
	for reason: String in ["timeouts", "left", "disconnect", "too_many_disconnects", "eight", "eight_foul", "eight_early"]:
		assert_ne(Strings.why({"winner": 0, "reason": reason}, 0), "", reason)
		assert_ne(Strings.why({"winner": 1, "reason": reason}, 0), "", reason)
	for reason: String in ["restart", "seat_taken", "no_show", "both_disconnected", "left", "disconnect", "too_many_disconnects"]:
		assert_ne(Strings.why({"reason": reason}, 0), "", reason)


func test_a_choice_that_is_closed_or_unknown_becomes_the_first_one() -> void:
	bar.pool_wins = 5
	bar.gear = {"table": "worn", "tool": "master"}
	assert_eq(bar.open_gear(), {"table": "worn", "tool": "bar"})
	for broken: Dictionary in [{}, {"table": 7.0, "tool": null}, {"table": "gold", "tool": []}]:
		bar.gear = broken
		assert_eq(bar.open_gear(), {"table": "back", "tool": "bar"})


func test_the_wins_come_with_the_welcome_and_choosing_ends_when_a_match_starts() -> void:
	bar.apply("WELCOME", {"user": {"id": "u", "name": "Ana"}, "server_time": 0, "place": "hub", "wins": [{"game": "pool", "wins": 4.0}]}, 0)
	assert_eq(bar.pool_wins, 4)
	bar.is_choosing_gear = true
	assert_eq(bar.screen(), "gear")
	bar.apply("ROOM_STATE", {"code": "ABCDE", "game": "pool", "players": ["Ana"]}, 0)
	assert_eq(bar.screen(), "room")
	bar.leave()
	assert_eq(bar.screen(), "hub")
