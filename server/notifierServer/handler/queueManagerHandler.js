const CollectionHandler = require('../../handler/collectionHandler');
const SendEmailHandler = require('./sendEmailHandler');

const collectionHandler = new CollectionHandler();
const sendMailHandler = new SendEmailHandler();

class QueueManagerHandler {    
    constructor() {
        // Native sequential FIFO queue (concurrency = 1), replacing external 'async' package
        this.pendingEntries = [];
        this.isProcessing = false;
    }

    async #drainQueue() {
        if (this.isProcessing) return;
        this.isProcessing = true;
        try {
            while (this.pendingEntries.length > 0) {
                const entry = this.pendingEntries.shift();
                const task = entry?.task ?? entry;
                try {
                    await this.processTask(task);
                } catch (err) {
                    console.error('Error processing task:', err);
                } finally {
                    entry?.onComplete?.();
                }
            }
        } finally {
            this.isProcessing = false;
        }
    }    

    // Method to process each task in the queue
    async processTask(task) {
        console.log("Alert Data received from queue for Processing! ");
		try {
			if (!Array.isArray(task?.typeList)) return;
			for (const type of task.typeList) {
				switch (type) {
					case "NOTIFICATION":
						// sendNotification(inData);
						break;
					case "SMS":
						// sendSMS(inData);
						break;
					case "EMAIL":
						await this.sendEmail(task);
						break;
					default:
						// invalidAlertType(inData, type);
						break;
				}
			}
		} catch (e) {
			console.error(`Error sending email to ${task?.emailList?.[0]}: ${e}`);
		}
    }

    sendEmail = async (alert) => {
        try {
			if (alert && alert.message) {
				await sendMailHandler.sendEmail(alert);
			} else {
				const message = "Since message body is empty, therefore Email can not be sent.";
				alert.remarks = message;
				alert.status = "INVALID";
				await collectionHandler.updateDocument(alert);
				console.log(message);
			}
		} catch (e) {
			alert.remarks = e.message;
			alert.status = "INVALID";
			await collectionHandler.updateDocument(alert);
			console.error("Exception while sending email" + e);
		}
    };

    // Method to add a task to the queue
    addTask(task, onComplete) {
        this.pendingEntries.push({ task, onComplete });
        console.log('Task Added In Queue.');
        void this.#drainQueue();
    }

}

module.exports = QueueManagerHandler;