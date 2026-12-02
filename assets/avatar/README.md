# NOVA avatar model

Put ONE of these files here (VRM is preferred because it carries expressions and eye tracking):

    assets/avatar/nova.vrm      <- VRM 0.x or 1.0 anime character
    assets/avatar/nova.glb      <- any rigged GLB (humanoid bones, optional blendshapes)

Reload NOVA: the 3D avatar replaces the orb automatically. No code changes needed.

Alternative without touching the repo: open NOVA > Avatar panel > "Load model" and pick a .vrm / .glb from the phone.
It is stored on the device (IndexedDB) and survives restarts.

Rules:
- Only use a model whose licence lets you use it in an app (check the VRM licence fields, e.g. VRoid Hub "allowed use").
- Keep it under ~25 MB for phones (VRoid Studio exports are usually 10-20 MB). Fewer than ~70k triangles and 2K textures is a good mobile target.
- Do not commit models you do not have redistribution rights for.
