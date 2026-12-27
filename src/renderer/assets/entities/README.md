# Entity icon atlas

`entity-icons-16.png` and `entity-icons-16.json` are the runtime 16×16 sprite
sheet used by the Entities page and stats icons: one sprite per entity type
across all supported Java versions.

- Mob sprites derive from the CC0 1.0 Universal
  [Simplexity-Development/Entity-Icons](https://github.com/Simplexity-Development/Entity-Icons)
  sheet; only one plain sprite per entity is kept, with unused variants removed.
- Remaining entity icons (projectiles, vehicles, display entities, technical
  entities, and newer mobs) are custom pixel art included in the sheet.
- Player heads are rendered separately from the skin textures received in
  player-info / 1.7 named-entity-spawn packets using
  `@daidr/minecraft-skin-renderer` (MIT).
