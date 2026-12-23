/** The Settings tab's stylesheets: the fixed shell (settingsShell.css) and My Team A (myTeamA.css), which draws inside
 *  it. A module of its own so node tests can stub it (node cannot load a .css import):
 *  mock.module("<path>/fun/settingsStyles.ts", { namedExports: {} }), as the desktop kit's deskStyles.ts does. */
import "./myTeamA.css";
import "./settingsShell.css";
