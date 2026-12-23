/** The stylesheets of the hosted phone pages outside a league (slice H6): H0's hosted phone sheets (phone/styles.ts: the
 *  kit's tokens and shared parts under .smp, the spec's hosted parts under .hsp) and this folder's page rules
 *  (outside.css, under .hpo), loaded last. A module of its own so node tests can stub it (node cannot load a .css
 *  import): mock.module("<path>/outside/outsideStyles.ts", { namedExports: {} }). */
import "../phone/styles";
import "./outside.css";
