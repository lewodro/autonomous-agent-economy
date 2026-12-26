/** Existing playable presets; shared by the renderer and the launch portrait. */
const names = ['starter', 'ember', 'atlas', 'nova', 'echo'];
export const VISITOR_SPRITES = names.map(name => ({
  id: 'visitor_' + name,
  sheet: `/assets/avatars/clean/${name}.png`,
  preview: `/assets/avatars/clean/${name}_preview.png`,
  frameWidth: 32, frameHeight: 32, selectable: true,
  animations: { idle_down: [0], idle_left: [3], idle_right: [6], idle_up: [9], walk_down: [0, 1, 2], walk_left: [3, 4, 5], walk_right: [6, 7, 8], walk_up: [9, 10, 11] },
}));
