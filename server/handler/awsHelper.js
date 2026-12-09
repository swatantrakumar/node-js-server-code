
const { S3Client, GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const { PassThrough } = require('node:stream');
const Config = require('../enum/config');

// Configure AWS SDK
const config = {
    region: Config.AWS_CONFIG.region
};
if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
    config.credentials = {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
    };
}

const s3Client = new S3Client(config);

class AWSHelper{    
    async saveFileToS3(bucketName, ud) {
        const stream = new PassThrough();
        try {
            const { fileName, fileData, innerBucketPath, isPublicFile } = ud;
    
            // Create metadata for the object
            const objectMetadata = {
                Metadata: {
                    'FILE_NAME': fileName
                }
            };
    
            // Convert fileData to a stream
            stream.end(fileData);
    
            // Create the parameters for S3 upload
            const params = {
                Bucket: bucketName,
                Key: innerBucketPath,
                Body: stream,
                Metadata: objectMetadata.Metadata
            };
    
            // If the file is public, set the ACL to public-read
            if (isPublicFile) {
                params.ACL = 'public-read';
            }
    
            // Upload the file to S3
            const putObjectResult = await s3Client.send(new PutObjectCommand(params));
            
            if (isPublicFile) {
                ud.publicUrl = `https://${bucketName}.s3.${Config.AWS_CONFIG.region}.amazonaws.com/${innerBucketPath}`;
            }
    
            return putObjectResult;
        } catch (error) {
            stream.destroy();
            console.error('Error while inserting file:', error.message);
            throw error;
        }
    }
    async getS3Object(bucket, key) {
        try {
            const params = {
                Bucket: bucket,
                Key: key,
            };
    
            // Fetch the object from S3 using the S3Client
            const command = new GetObjectCommand(params);
            const s3Object = await s3Client.send(command);
    
            return s3Object;
        } catch (error) {
            console.error('Error fetching S3 object:', error);
            throw error;
        }
    }
    async getObjectBytes(objectContentStream) {
        try {
            // Convert the stream (Body) into a Buffer (byte array)
            const chunks = [];
    
            for await (const chunk of objectContentStream) {
                chunks.push(chunk);
            }
    
            return Buffer.concat(chunks);
        } catch (error) {
            objectContentStream?.destroy?.();
            console.error('Error converting S3 object stream to bytes:', error);
            throw error;
        }
    }
}
module.exports = AWSHelper;