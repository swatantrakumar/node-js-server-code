const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

function resolveSafePath(baseDir, targetPath) {
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(resolvedBase, targetPath);
    const relative = path.relative(resolvedBase, resolvedTarget);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error('Invalid file path: path traversal detected');
    }
    return resolvedTarget;
}

class LocalStorageFileHandler {
    async saveFileToStorage(bucketName, ud) {
        const result = {};
    
        try {
            const { fileData, innerBucketPath } = ud;
            const fullPath = resolveSafePath(process.cwd(), innerBucketPath);
            const folderPath = path.dirname(fullPath);

            if (await this.createFolderPath(folderPath)) {
                const base64Data = fileData.replace(/^data:.+;base64,/, '');
                const binaryData = Buffer.from(base64Data, 'base64');
                
                await fsp.writeFile(fullPath, binaryData);
    
                result.success = 'File uploaded successfully';
                result.path = fullPath;
            } else {
                result.error = 'Could not get folder path';
            }
        } catch (error) {
            console.error('Error while inserting file:', error.message);
            result.error = `Error while inserting file: ${error.message}`;
        }
    
        return result;
    }
    async createFolderPath(folderPath) {
        try {
            await fsp.mkdir(folderPath, { recursive: true });
            return true;
        } catch (error) {
            console.error('Error creating folder path:', error.message);
            return false;
        }
    }
    getFileBytes(bucket, key) {
        try {
            const baseRoot = path.resolve(process.cwd(), bucket);
            const filePath = resolveSafePath(baseRoot, key);
            return fs.readFileSync(filePath);
        } catch (error) {
            console.error('Error reading file:', error);
            return null;
        }
    }
    
}
module.exports = LocalStorageFileHandler;