# Cinematics and atmosphere

Tools for scripted scenes: the **Cinema** panel and the **Cinema tool** (C). Everything is built from stock
entities the game already has, the way the shipped missions (`sp_valley`, `sp_radio_tower`) do their cutscenes, so
no game code is needed. Each piece is triggered by one input, which a mission stage action or any output can fire.
Code: `src/lw/cinematics.ts`, `cinematicsAction.ts`, `particles.ts`, `src/edit/cinemaTool.ts`,
`src/ui/cinemaPanel.ts`, `src/render/cinemaPreview.ts`, `cinematicsRenderer.ts`.

| Piece | Built from | Trigger |
|---|---|---|
| 🎬 Camera shot | `point_viewcontrol` looking at an `info_target`, moving to a `path_corner` | `<shot> → Enable` |
| 🛤 Unit route | `path_track` nodes, a `<path>_go` relay with `Order` / `QueueOrder` | `<path>_go → Trigger` |
| ✈ Flyby | `func_tracktrain` on the path carrying a dropship or gunship model | `<path>_flyby → StartForward` |
| 🎥 Follow the flyby (untested) | `wars_player_follow_entity` + relay | `<path>_flyby_go → Trigger` |
| ✦ Particles | `info_particle_system` | `Start`, `Stop`, `DestroyImmediately`, `Kill` |
| 📺 Screen to static | two `func_brush` panels | `<screen>_static → Enable` / `Disable` |
| 🌫 Atmosphere | a relay driving `env_fog_controller` and a `color_correction` | `<preset> → Trigger` |

## Scenes

The **Scenes** section at the top of the Cinema panel (code: `src/ui/scenePanel.ts`, built by `buildScenes` in `missionBuild.ts`)
strings cinema pieces, messages and sounds into one sequence. A scene is a list of beats, saved with the mission
flowchart (`maps/<name>.mission.json`) and built into entities with it; fire **Trigger** on `mf_scene_<id>` to play it.

| Beat | Does | The next beat follows |
|---|---|---|
| 🎬 Camera shot | enables a `point_viewcontrol` from the list of shots | after the shot's own length (its `wait`), plus an optional pause |
| 💬 Message | shows a `wars_messagebox` (speaker and hint as in Mission flow; long texts split into boxes) | when the player presses Continue, or after N seconds if it closes itself |
| 🔊 Sound | plays a file to everyone through an `ambient_generic` made for it (play everywhere, not looped), or an `ambient_generic` already in the map | after the seconds you give it; **Use file length** reads them from the file |
| ⏱ Wait | a pause | after the seconds |
| ⚡ Fire an input | any input on any entity; the **+ Fire…** list offers the unit routes, flybys, particles, screens and atmosphere presets already in the map | at once, or after a pause |

- A beat marked **together** starts at the same moment as the one before it (a sound under a camera move, a unit route
  with a flyby). The beat and its together beats form a group, and the next beat starts when the whole group is over
  (built with a `math_counter` that each member adds one to).
- Every beat has a **delay**: it waits that many seconds before starting, counted from the end of the previous group, or from
  the start of its group for a beat marked together. That puts something in the middle of a shot (a door opening two
  seconds into the camera move). In the map it is added to the output that starts the beat.
- Each scene shows its length: the seconds of its timed beats, plus how many messages wait for Continue.
- **Play it from the mission:** in Mission flow, a stage's **▶ Play scene…** adds an action that fires
  `mf_scene_<id> → Trigger`; in the layout tool an area's **Events** has a *Play scene* kind.
- **Build into map** (or Mission flow's build, or Compile & test) turns the scenes into entities; rebuilding replaces
  them. The checker reports a shot, sound or input target that is not in the map.
- Like all cutscene cameras, shots only work in a map run with one player slot (see below). Scenes are a part of the
  mission flowchart, so the first scene on a map without one adds a flowchart with a single Briefing stage.
- **▶ Preview scene** plays it in the viewport: camera shots move the editor camera along the game's route between
  letterbox bars, messages show in a box (Continue, Enter or Space; or they close themselves), sounds play through the
  editor's audio, and fired inputs are listed but not run. **Fast ×4** speeds the clock, Esc or Stop ends it and puts the
  camera back. The timing logic is `src/lw/sceneRunner.ts`, the same rules `buildScenes` wires into the map.
- **📝 Script** shows the scene as text and takes a pasted dialogue (`src/lw/dialogue.ts`); *Replace beats* or *Add to
  the end*, and lines that can't be read are listed:

  ```
  Commander: Welcome to the border.        a message: Speaker: text
  (Stay close to the wall.)                its hint line
  Teo: Radio check, one two. {3}           {3} at the end: closes itself after 3 s
  Still on the radio.                      no speaker: continues the message above
  [shot shot_intro]    [wait 2]            a camera shot; a pause (+1 after a shot or fire pauses after it)
  [sound vo/radio.wav 5]    [sound @alarm 3]   a file and how long it plays; or an ambient_generic by name
  [fire convoy_go Trigger]                 an input to any entity (a value may follow)
  & [sound vo/under.wav 4]                 starts together with the line before it
  & @2 [fire gate1 Open]                   @2 before a line delays its start by 2 s (after any &)
  // a comment
  ```
- **📋 From template…** starts a scene from a ready-made list of beats with blanks (`src/lw/sceneTemplates.ts`); each blank
  has a box with suggestions from the map (camera shots, flybys, unit_makers, doors, atmosphere presets, ambient_generics),
  and **New from view** makes a camera shot from the current view. Blanks marked optional leave their beats out when empty.
  *Create scene* makes a new scene; *Add to "…"* appends the beats to the open one. The result is an ordinary scene to edit.

  | Template | Beats |
  |---|---|
  | 📋 Briefing | a camera shot over the objective with the commander's line alongside it (waits for Continue) |
  | 🚁 Reinforcements arrive | a radio call, the flyby (a `…_flyby` train) watched by a camera, then the friendly wave is enabled |
  | 🚪 Gate opens on camera | a shot of the gate while the door opens (after a delay you set, 2 s by default), then a line |
  | ⚠ Ambush | a shout with an alarm sound under it, then one or two waves are enabled |
  | 📻 Radio exchange | a pasted back-and-forth, read as a script |
  | 🏁 Ending | an atmosphere change and a last shot, then the closing line; fire it from the last stage |
- Not in game yet: the whole sequence has not been played in Lambda Wars, only built, checked and previewed here.

## Camera shots

- Frame the shot in the viewport and click **+ Shot from current view**: the camera goes where the editor camera
  is and looks at the middle of the screen. **End = view** turns it into a move to a second position; **Look at
  screen centre** and **Length** change it.
- **▶ Preview** plays it in the viewport between letterbox bars, moving the way the engine moves a
  `point_viewcontrol` (speed ramp and smoothing from `CTriggerCamera::Move`). The shot freezes the player and hands
  the view back after its length. An orange frustum and line show each shot.
- `point_viewcontrol` takes the player from the input's activator, or else from `UTIL_GetLocalPlayer()`, which
  returns nothing on a server with more than one slot. Stage actions, `logic_auto`, timers and relays fire without
  a player, so their shots only work with `maxplayers 1`; the editor launches `sp_` maps that way.

## Paths, routes and flybys

- In *Path* mode the Cinema tool adds nodes at a height above the clicked surface; a selected end node keeps
  extending its path, Esc starts a new one. Selecting a node offers its height (or the whole path's), removing it,
  and closing or opening a loop.
- **Units along a path**: `<path>_go` gives the named unit `Order` to the first node and `QueueOrder` to the rest.
  **Can't be hurt** adds `MakeImmortal`, **AI-controlled** adds `MakeUncontrollable`. Units walk or fly at their own
  height, so ground routes need nodes on the navmesh.
- **Flybys**: a `func_tracktrain` follows the nodes at their exact heights carrying a dropship, dropship with
  container, gunship or helicopter model. It is a model, not a unit; spawn real reinforcements where it lands. The
  follow camera fires its inputs but the RTS camera doesn't track the model, so use a camera shot aimed at the route.

## Particles and screens

- The particle picker lists every effect in the PCF files `particles_manifest.txt` loads (`src/assets/pcf.ts` reads
  the names from the binary DMX), with favourites: smoke column, skyline smoke, burning car, fires, embers, sparks.
  The viewport draws each as a puff sized and coloured by a guess from its name; there is no PCF renderer.
- *Screen* mode puts a picture panel on the clicked wall and, a unit in front of it, a static panel
  (`effects/screen_monitor_blank`) that starts disabled. Animated texture swaps aren't possible: none of the game's
  materials has a `ToggleTexture` or `MaterialModify` proxy.

## Atmosphere

Presets the mission blends between, each a `logic_relay` that sets the fog's lerp targets (colour, start, end) and
lerp time, starts the transition and fades its own `color_correction` in while the others fade out. The defaults
follow a day-to-night arc: grey daylight, dusk with fires (orange fog, `cc_thunder`) and Citadel glow (blue fog,
`ep2_outland_01_blue`). **👁 Preview** shows the fog and a tint approximating the colour table in the viewport.

The sun and ambient light can't change at runtime: lightmaps are baked, and `light_environment` becomes a
`light_deferred_global` without inputs at map start. A lighting arc is fog, colour correction, particles and sound.

Test map: `maps/sp_cine_test.vmf` (a camera move, a dropship flyby, smoke and a burning car, a screen and two
atmosphere presets, all fired from `logic_auto`).
