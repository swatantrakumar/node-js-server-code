const mongoose = require('mongoose');
const Operators = require("../enum/operator");
const ModificationLog = require("../model/generic/modificationLog");
const CommonUtils = require("../utils/commonUtils");
const QueryCriteria = require("./queryHandler/queryCriteria");
const QueryHandler = require("./queryHandler/queryHandler");
const Config = require('../enum/config');

const queryHandler = new QueryHandler();
const commonutil = new CommonUtils();

// Shared module-level caches prevent leaking connection pools across CollectionHandler instances
const connectionCache = new Map();
const pendingConnections = new Map();

class CollectionHandler {
    constructor(){
        this.connectionCache = connectionCache;
    }
    
    async findDocumentById(model,id,key='',list=''){
        let user = null;        
        if(key){
            const query = { [key]: id };
            user = await model.findOne(query).select(list);                    
        }else{
            user = await model.findById(id).select(list);
        }
        return user;
    }
    async findAllDocuments(model, select='', queryCriteriaList = {}, orderBy=null){
        const query = queryHandler.buildMongoQuery(queryCriteriaList);
        const sortObject = queryHandler.handleSort(orderBy);
        let dataList = [];
        try {
            dataList = await model.find(query)
                        .sort(sortObject)
                        .select(select)
                        .exec();
        } catch (error) {
            console.log(error);
        }
        return dataList;
    }
    async checkDocumentExists(model,queryCriteriaList){
        model = await this.getModelForNewDb(model,"central_notifier");
        const query = queryHandler.buildMongoQuery(queryCriteriaList);
        return model.exists(query);
    }
    async getModelForNewDb(model,dbName){
        let modelName = model.modelName ? model.modelName : model.collection ? model.collection.modelName : '';
        let collectionName = model.collection.name;
        let schema = model.schema;
        dbName = dbName ? dbName : model?.db?.name
        if(dbName){
            let getDbConnection = await this.getDynamicDbConnection(dbName);
            // Create and return the dynamic model
            let dbModel = getDbConnection.model(modelName, schema, collectionName);
            if(dbModel){
                model = dbModel;
            }
        }
        return model;
    }
    async findDocument(model, field, value,operator = Operators.EQUAL, dbName='') {
        let object = {};
        object[field] = value;
        const valueObject  = commonutil.getValueFromJSONObject(object,field);
        let queryCriteriaList = [];
		queryCriteriaList.push(new QueryCriteria(field,"string",operator,valueObject));
        const query = queryHandler.buildMongoQuery(queryCriteriaList);
        let list = [];
        try {
          list = await model.find(query)                        
                        .exec();
        } catch (error) {
            console.log(error);
        }
        if(list && Array.isArray(list) && list.length > 0){
            return list[0];
        }        
        return null;        
    }
    async findAllDocumentsWithListQueryCriteria(model,queryCriteriaList,orderBy=null,pageNo=1,limit,select = '',dbName = ''){
        if(dbName){
            model = await this.getModelForNewDb(model,"central_notifier");            
        }
        const query = queryHandler.buildMongoQuery(queryCriteriaList);
        const parsedLimit = Number(limit) || 0;
        const skipAmount = parsedLimit > 0 ? (Math.max(1, pageNo) - 1) * parsedLimit : 0;
        const sortObject = queryHandler.handleSort(orderBy);
        let list = [];
        try {
          let cursor = model.find(query)
                        .sort(sortObject)
                        .skip(skipAmount);
          if (parsedLimit > 0) {
              cursor = cursor.limit(parsedLimit);
          }
          list = await cursor.select(select).exec();
        } catch (error) {
            console.log(error);
        }
        return list;
    }  
    async findDocumentsWithListQueryCriteria(model, queryCriteriaList,  orderBy, dbName = '') {
        const query = queryHandler.buildMongoQuery(queryCriteriaList);
        const sortObject = queryHandler.handleSort(orderBy);
        let list = [];
        try {
            list = await model.find(query)
                          .sort(sortObject)
                          .exec();
          } catch (error) {
              console.log(error);
          }
        if(list && Array.isArray(list) && list.length > 0){
            return list[0];
        }        
        return null;
    }
    async findFirstDocumentWithListQueryCriteria(model, queryCriteriaList, dbName = "") {
        const query = queryHandler.buildMongoQuery(queryCriteriaList);
        const result = await model.find(query).exec();
        if (result && Array.isArray(result) && result.length > 0) {
            return result[0];
        }
        return null;
    }
    async count(clazz, queryCriteriaList) {        
        const query = queryHandler.buildMongoQuery(queryCriteriaList);
        const count  = await clazz.countDocuments(query);
        return count;
    }  
    async insertDocument(object,dbName=''){        
        try {
            if(dbName){
                let model = await this.getModelForNewDb(object,dbName);
                let objectWithModel = new model(object);
                await objectWithModel.save();
            }else{
                await object.save();
            }            
        } catch (error) {
            console.log("Insert Document Issue : =" + error);
        }
    }
    async updateDocument(object,dbName=''){
        let result = null;
        try {
            const filter = { _id: object._id };  // or any other unique field
            const update = { $set: object };  // the fields to update
            const options = { upsert: true, new: true };  // upsert inserts if not found, new returns the updated doc
            let model = await this.getModelForNewDb(object,dbName);
            result = await model.findOneAndUpdate(filter, update, options);
            let jsonObject = JSON.parse(JSON.stringify(object));
            await this.saveModificationLog(jsonObject);  
        } catch (e) {
            console.log(e.stack);
            console.error("Exception Encountered with Creating Document");
        }
        return result;
    }
    async insertDocumentWithLog(model, jsonObject,  obj){
        let result = null;
        try {
            const filter = { _id: obj._id };  // or any other unique field
            const update = { $set: obj };  // the fields to update
            const options = { upsert: true, new: true };  // upsert inserts if not found, new returns the updated doc
            result = await model.findOneAndUpdate(filter, update, options);            
            await this.saveModificationLog(jsonObject);
        } catch (e) {
            console.log(e.stack);
            console.error("Exception Encountered with Creating Document");
        }
        return result;
    }
    async saveModificationLog(imcomingObject) {
        try {
            const log = new ModificationLog();
            log.collection_name = imcomingObject._class;
            log.object_id = imcomingObject._id;
            log.currentObject = JSON.parse(JSON.stringify(imcomingObject));
            log.createdByName = imcomingObject.createdByName ? imcomingObject.createdByName : imcomingObject.updatedByName  ? imcomingObject.updatedByName : "System Admin" ;
            
            await this.insertDocument(log);
            console.log("Modification log saved for {} - {} ", imcomingObject._id);
        } catch (e) {
            console.log("Error while saving modification log {}"+e.message);
            console.error(e.stack)
        }
    }   
    async getDynamicDbConnection(dbName) {
        // Reuse the existing connection if it exists and is open/connecting
        const existing = connectionCache.get(dbName);
        if (existing && existing.readyState !== 0 && existing.readyState !== 3) {
            return existing;
        }

        if (pendingConnections.has(dbName)) {
            return pendingConnections.get(dbName);
        }

        // Create and deduplicate a single connection per database name
        const connectPromise = mongoose.createConnection(Config.MONGODB_URI, { 
            dbName,
            connectTimeoutMS: 50000,
            serverSelectionTimeoutMS: 50000
        }).asPromise();

        pendingConnections.set(dbName, connectPromise);
        try {
            const connection = await connectPromise;
            connectionCache.set(dbName, connection);
            return connection;
        } finally {
            pendingConnections.delete(dbName);
        }
    }

    static async closeAllDynamicConnections() {
        const closeTasks = [];
        for (const [dbName, conn] of connectionCache.entries()) {
            closeTasks.push(
                conn.close().catch((err) => {
                    console.error(`Error closing dynamic DB connection ${dbName}:`, err);
                })
            );
        }
        connectionCache.clear();
        await Promise.all(closeTasks);
    }
    
}

module.exports = CollectionHandler;