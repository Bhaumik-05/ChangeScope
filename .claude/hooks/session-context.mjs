// At session start: tell Claude which feature the branch belongs to and what comes next.
import { branch, feature } from './lib.mjs';

const name = branch();
const f = feature(name);
if (!f) console.log(`ChangeScope: branch "${name}" is not a feature branch. Run /cs-status to choose the next feature.`);
else if (!f.folder) console.log(`ChangeScope: ${f.id} has no spec yet. The next command is /cs-spec ${f.id}.`);
else console.log(`ChangeScope: ${f.folder}, status ${f.status}, ${f.done} of ${f.total} tasks done.${f.next ? ` Next task: ${f.next}` : ''} Spec: documents/specs/${f.folder}/spec.md`);
