const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

class VersionRestController {
    static getVersion = async (req, res) => {
        try {
            const versionInfo = await VersionRestController.readVersionInformation();
            res.send(versionInfo);
        } catch (e) {
            res.status(500).send(e.message);
        }
    }

    static async readVersionInformation() {
        const filePath = path.join(__dirname, 'git.properties');

        try {
            const data = await fs.readFile(filePath, 'utf-8');
            console.log('Version Information read from git.properties');
            return data;
        } catch (err) {
            if (err.code !== 'ENOENT') {
                console.error('Error reading git.properties:', err.message);
                return 'Version Information could not be retrieved';
            }
        }

        try {
            const [{ stdout: commitOut }, { stdout: branchOut }, { stdout: versionOut }] = await Promise.all([
                execFileAsync('git', ['rev-parse', 'HEAD']),
                execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD']),
                execFileAsync('git', ['describe', '--tags'])
            ]);
            const versionInfo = {
                'git.commit.id': commitOut.trim(),
                'git.branch': branchOut.trim(),
                'git.build.version': versionOut.trim()
            };
            console.log('Version Information generated dynamically from git');
            return versionInfo;
        } catch (err) {
            console.error('Error generating version info from git:', err.message);
            return 'Version Information could not be retrieved';
        }
    }
}
module.exports = VersionRestController;

