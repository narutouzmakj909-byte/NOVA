# NOVA 2.0 architecture

```
index.html (existing app, patched at 5 hook points)  <-- window.NOVA_BRIDGE (only door into app state)
   |  events: nova:state, nova:audio, nova:agent, nova:avatar-status
src/nova2/bootstrap.js  -> creates window.NOVA2 {agent, voice, avatarCtl}; UI panel; lazy avatar start
src/agent/   AgentCore -> AgentPlanner (intent+plan) -> AgentExecutor -> ToolRegistry/PermissionManager -> AgentMemory, AgentEvents
src/voice/   VoiceEngine (chunk, prefetch, queue, interrupt) -> AudioManager ; VoiceSettings ; SpeechRecognition (wrapper, not yet wired)
src/avatar/  AvatarController -> AvatarRenderer (lazy three) / AvatarLoader (VRM+GLB) / ExpressionController / AnimationController / LipSyncController / AvatarState
lib/         providers.js (router) validate.js ratelimit.js      server.js (routes, CORS, static allowlist)
```
Flow: user text -> `turn()` -> `NOVA2.agent.handle()` -> plan -> tools (`web_search`, `llm_answer`, `memory_*`, `task_*`, `reminder_create`) -> validated result -> text -> `NOVA2.voice.speak()` -> `nova:audio` -> lip sync. Avatar state follows `setState()` (`nova:state`) and agent events.
Failure isolation: if any NOVA 2.0 module fails to load, `window.NOVA2.agent/voice` stay undefined and the original code paths run. If WebGL/model/Three fails, the orb stays visible.
Avatar model sources: IndexedDB (loaded in-app) > `assets/avatar/nova.vrm` > `assets/avatar/nova.glb`.
Three.js: importmap injected at runtime, local `/vendor/...` if present else pinned jsDelivr CDN.
