// An enum, where `Medium`, `SayTone` and `Feeling` are named-values objects: a game adds to those; this set is closed, the library's own.
/**
 * Which way a seen or heard thing is: the compass clockwise from north, then round the looker clockwise from ahead,
 * then above or below (3D, steeper than 45°), then `Away` where no way can be told. Saves and logs keep the values.
 */
export var Bearing;
(function (Bearing) {
    Bearing["North"] = "north";
    Bearing["Northeast"] = "northeast";
    Bearing["East"] = "east";
    Bearing["Southeast"] = "southeast";
    Bearing["South"] = "south";
    Bearing["Southwest"] = "southwest";
    Bearing["West"] = "west";
    Bearing["Northwest"] = "northwest";
    Bearing["Ahead"] = "ahead";
    Bearing["AheadRight"] = "ahead_right";
    Bearing["Right"] = "right";
    Bearing["BehindRight"] = "behind_right";
    Bearing["Behind"] = "behind";
    Bearing["BehindLeft"] = "behind_left";
    Bearing["Left"] = "left";
    Bearing["AheadLeft"] = "ahead_left";
    Bearing["Above"] = "above";
    Bearing["Below"] = "below";
    Bearing["Away"] = "away";
})(Bearing || (Bearing = {}));
/**
 * How sight and hearing tell where a thing is: from the one looking (`Relative`, "Mira 12m to your right"), by the
 * compass of the world's axes (`Absolute`, "Mira 12m south"), or both (`Both`, "Mira 12m to your right (south)"). In 3D,
 * a thing more up or down than away is `above you` / `below you` in every mode; `Both` adds its compass ("above you (north)").
 */
export var BearingMode;
(function (BearingMode) {
    BearingMode["Relative"] = "relative";
    BearingMode["Absolute"] = "absolute";
    BearingMode["Both"] = "both";
})(BearingMode || (BearingMode = {}));
//# sourceMappingURL=perception-types.js.map