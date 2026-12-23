/** The Hosted Leagues on Phones stylesheets: the kit's (phoneKit.css, the port of spec/app.css and spec/sm.css, through
 *  the kit's own styles module), the hosted parts ported from spec/hosted.css (hostedPhone.css, generated) and the
 *  shell's own rules (hostedShell.css). A module of its own so node tests can stub it (node cannot load a .css import):
 *  mock.module("<path>/pages/hosted/phone/styles.ts", { namedExports: {} }). Only the hosted phone chunk imports it,
 *  so nobody without the switch downloads these sheets. */
import "@/components/leagues/phone/kit/phoneStyles";
import "./hostedPhone.css";
import "./hostedShell.css";
