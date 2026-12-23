/**The ported spec (phoneKit.css, generated), the shell's own screen styles
 *  (phoneShell.css), and the screens' own sheets ported from their spec blocks (the Waiver screens, the player card).
 *  A module of its own so node tests can stub it (node cannot load a .css import):
 *  mock.module("<path>/kit/phoneStyles.ts", { namedExports: {} }).
 */
import "./phoneKit.css";
import "./phoneShell.css";
import "../screens/waiver/waiver.css";
import "../card/playerCard.css";
import "./infoTip.css";
