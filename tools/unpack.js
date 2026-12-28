// Step 1 of tools/update.py: copies the script, data tables, icons and models the compendium needs out of a
// Choice Battle map and the game folder it is installed in.
//
//   node tools/unpack.js tables <map.w3x> <work dir>
//   node tools/unpack.js files  <archive>  <list.txt> <out dir>
const fs = require('fs');
const path = require('path');
const { open } = require('./mpq.js');

const TABLES = [
    'war3map.j', 'war3map.w3a', 'war3map.w3u', 'war3map.w3t',
    'Units\\AbilityData.slk', 'Units\\UnitAbilities.slk', 'Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitUI.slk',
    'Units\\ItemData.slk', 'Units\\CampaignUnitStrings.txt', 'Units\\CampaignAbilityStrings.txt',
    'Units\\CommonAbilityStrings.txt', 'Units\\ItemAbilityStrings.txt', 'Units\\ItemStrings.txt',
];

function save(dest, data) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
}

const [mode, archive, a, b] = process.argv.slice(2);
if (mode === 'tables') {
    const mpq = open(archive);
    for (const name of TABLES) {
        const data = mpq.read(name);
        if (!data) throw new Error(`${name} is not in ${archive}`);
        save(path.join(a, ...name.split('\\')), data);
    }
    console.log(`${TABLES.length} tables from ${path.basename(archive)}`);
} else if (mode === 'files') {
    const mpq = open(archive);
    let n = 0;
    for (const name of fs.readFileSync(a, 'utf8').split(/\r?\n/).filter(Boolean)) {
        let data = null;
        try { data = mpq.read(name); } catch (e) { console.log(`  ${name}: ${e.message}`); }
        if (!data || !data.length) continue;
        save(path.join(b, ...name.toLowerCase().split('\\')), data);
        n++;
    }
    console.log(`${n} files from ${path.basename(archive)}`);
} else {
    console.log('usage: node unpack.js tables <map> <work dir> | files <archive> <list> <out dir>');
    process.exit(1);
}
