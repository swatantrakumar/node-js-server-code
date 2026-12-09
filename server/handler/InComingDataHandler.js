const mongoose = require('mongoose');
const { ObjectId } = mongoose.Types;
const cacheService  = require('../cache/cacheService');
const CommonUtils = require('../utils/commonUtils');
const Config = require('../enum/config');
const ObjectKeyHandler = require('./objectHandler');
const CollectionHandler = require('./collectionHandler');
const SeriesHandler = require('./seriesHandler');
const FreemarkerTemplateWriter = require('./freeMarker/freemarkerTemplateWriter');
const EmailTemplate = require('../model/generic/emailTemplate');
const AttachmentHandler = require('./attachmentHandler');


const commonUtil = new CommonUtils();
const objectKeyHandler = new ObjectKeyHandler();
const collectionHandler = new CollectionHandler();
const seriesHandler = new SeriesHandler();
const freemarkerTemplateWriter = new FreemarkerTemplateWriter();
const attachmentHandler = new AttachmentHandler();

class InComingDataHandler {
    updateCreatorUpdaterInfoInJson(result, jsonObject, user){
        try {
            if(user){
                const activeUser = cacheService.getActiveUserJSONMap().get(user.email.toLowerCase());
                if (activeUser) {
                    jsonObject.requesting_user = activeUser;
                }
                if (!Object.hasOwn(jsonObject, "createdBy")) {
                    jsonObject.createdBy = user.email;
                    jsonObject.createdByName = user.name;
                    jsonObject.createdDate = commonUtil.getJsonAcceptableDate(new Date());
                    jsonObject.status = jsonObject.status ? jsonObject.status : "Active";
                } else {
                    jsonObject.updatedBy =  user.email;
                    jsonObject.updatedByName = user.name;
                    jsonObject.updatedDate = commonUtil.getJsonAcceptableDate(new Date());
                }
                if (jsonObject.refCode == null || jsonObject.refCode == "") {
                    jsonObject.refCode = user.refCode || Config.DEFAULT_REFCODE;
                }
            } else {
                result.set("error", "Unable to authenticate requesting user, Access Denied !!!");
                return true;
            }
        } catch (e) {
            console.error(e.stack);
        }
        return false;
    }
    async saveOrUpdateMasterObject(result, coll, jsonObject){
        if (coll) {
            let clazz = null;
            try {
                clazz = await cacheService.getModel(coll);
            } catch (e) {
                console.log("Unable to Find Class against incoming object {}", coll);
            }
            try {
                await this.enrichOjectAndSave(result, coll, jsonObject, clazz);
            }catch (e){
                result.set("error" , e.message);
            }
        }
    }
    populateDefaultRefCode(object){
        try {
            if (!object?.refCode) {
                object.refCode = Config.DEFAULT_REFCODE;
            }
        } catch (e) {
            if (object && typeof object === 'object') {
                object.refCode = Config.DEFAULT_REFCODE;
            }
        }
    }
    async enrichOjectAndSave(result, coll, jsonObject, clazz){
        this.populateDefaultRefCode(jsonObject);
        let key = null;
        let data;
        if (!await this.isDuplicate(clazz, coll, jsonObject, result)) {
            switch (coll) {               
                default:
                    key = await this.updateSerialEnrichObjectAndSave(clazz, coll, jsonObject);
                    break;
            }
            if (key && key._id) {
                data = await collectionHandler.findDocumentById(clazz, key._id);
                result.set("success", "success");
                result.set("data", data);
                // sendWhatsAppNotification(coll, jsonObject, clazz);
            } else {
                result.set("error", "error occurred");
            }
        } else {
            result.set("error", "duplicate error !!!");
        }
    }
    async isDuplicate(clazz, collection, incomingObject, result) {
        try {            
            const primaryKeys = cacheService.getPrimaryKeysForPojo(collection);
            if (primaryKeys && primaryKeys.length > 0) {
                const queryCriteriaList = objectKeyHandler.getUniqueKeyQuery(collection, incomingObject);
                const persistedObject = await collectionHandler.findFirstDocumentWithListQueryCriteria(clazz, queryCriteriaList);
                if (persistedObject) {                    
                    const jsonObject = JSON.parse(JSON.stringify(persistedObject));
                    let prevVersion = 0;
                    try {
                        if (jsonObject.version) {
                            prevVersion = jsonObject.version;
                        }
                    } catch (e) {
                        console.log("Error while getting previous version ");
                    }
                    if (incomingObject._id) {
                        if (jsonObject._id != incomingObject._id) {
                            result.set("persisted", persistedObject);
                            return true;
                        } else {
                            incomingObject.version = ++prevVersion;
                            result.set("persisted", persistedObject);
                            return false;
                        }
                    } else {
                        result.set("persisted", persistedObject);
                        return true;
                    }
                }
            }
        } catch (e) {
            console.error(e.stack);
        }
        return false;
    }
    async updateSerialEnrichObjectAndSave(clazz, coll, jsonObject){        
        await seriesHandler.populate_series(coll, jsonObject, null, null);    /// done
        await this.inDataEnricher(coll, jsonObject);
        this.updateAltNameInObject(jsonObject);
        if (!jsonObject._id) {
            jsonObject._id =  new ObjectId().toString();
        }
        try {
            await attachmentHandler.handleAssociatedFile(coll, jsonObject, null);
        } catch (e) {
            console.log("Error while saving attachment {}", e.message);
        }        
        return collectionHandler.insertDocumentWithLog(clazz,jsonObject,JSON.parse(JSON.stringify(jsonObject)));
    }
    inDataEnricher = async (col, jsonObject) => {
        switch (col.toLowerCase()) {            
            case "pojo_master":
                if (jsonObject.class_fields) {
                    try {
                        const template = await this.getTemplate("POJO_GENERATOR");
                        jsonObject.code_string = await freemarkerTemplateWriter.getHtmlContentForObject(JSON.parse(JSON.stringify(jsonObject)), template);

                    } catch (e) {
                        console.log("Error while generating code string {}", e.message);
                    }
                }
                break;
        }
    }
    getTemplate = async (templateName) => {
        let template = '';
        
        try {
            const emailTemplate = await collectionHandler.findDocument(EmailTemplate,"type",templateName);
    
            if (emailTemplate) {
                template = emailTemplate.body;
            }
        } catch (error) {
            console.error('Error fetching email template:', error);
        }
    
        return template;
    };
    updateAltNameInObject(object) {
        try {
            if (object.name) {
                object.altname = commonUtil.getTrimmedString(object.name.toString());
                if(object.altname == ""){
                    object.altname = object.name;
                }
            }

        } catch (e) {
            console.error(e.stack);
        }
    }
}

module.exports = InComingDataHandler;