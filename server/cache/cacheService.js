const path = require('node:path');
const mongoose = require('mongoose');
const { pathToFileURL } = require('node:url');
const Config = require('../enum/config');
const ClientConfiguration = require('../model/generic/clientConfiguration');
const ExportConfiguration = require('../model/generic/exportConfiguration');
const PojoMaster = require('../model/generic/pojoMaster');
const CommonUtils = require('../utils/commonUtils');
const ApplicationProperties = require('../model/generic/applicationProperties');
const BaseEntity = require('../model/baseEntity');
const IgnoreNull = require('../model/ignoreNull');

const commonUtil = new CommonUtils();

class CacheService {
    constructor() {
        if (!CacheService.instance) {
            this.cache = new Map();
            this.cacheTimers = new Map();
            this.pojoMap = new Map();
            this.fieldMap = new Map();
            this.userIdWithAppRoleIds = new Map();
            this.rollIdWithCriteriaList = new Map();
            this.userIdWithTemplateTabIdMap = new Map();
            this.userIdWithFevouriteTemplateTabIdMap = new Map();
            this.export_configuration = new Map();
            this.application_properties = new Map();
            this.clientConfigurations = new Map();
            this.activeUserJSONMap = new Map();
            this.coreModuleList = [];
            // For Central-Environment..
            this.fieldEnricherPropertiesMapForCentral = new Map();
            CacheService.instance = this;
        }

        return CacheService.instance;
    }

    set(key, value, ttl = 3600) {
        const existingTimer = this.cacheTimers.get(key);
        if (existingTimer) {
            clearTimeout(existingTimer);
            this.cacheTimers.delete(key);
        }

        const now = Date.now();
        const expiry = now + ttl * 1000;
        this.cache.set(key, { value, expiry });

        if (ttl > 0) {
            const timer = setTimeout(() => {
                this.cache.delete(key);
                this.cacheTimers.delete(key);
            }, ttl * 1000);
            timer.unref?.();
            this.cacheTimers.set(key, timer);
        }
    }

    get(key) {
        const now = Date.now();
        const cachedItem = this.cache.get(key);

        if (!cachedItem) {
            return null;
        }

        if (now > cachedItem.expiry) {
            this.delete(key);
            return null;
        }

        return cachedItem.value;
    }

    delete(key) {
        const existingTimer = this.cacheTimers.get(key);
        if (existingTimer) {
            clearTimeout(existingTimer);
            this.cacheTimers.delete(key);
        }
        this.cache.delete(key);
    }

    clear() {
        for (const timer of this.cacheTimers.values()) {
            clearTimeout(timer);
        }
        this.cacheTimers.clear();
        this.cache.clear();
    }
    async cacheStaticData(){
      await this.preparePojoMap();
      await this.prepareExportConfiguration();
      await this.prepareClientConfiguration();
      await this.prepareApplicationProperties();
    }
    async preparePojoMap(){
        try {
            const collection = await PojoMaster.find({}).exec();
            if(collection && collection.length > 0){
                const now = Date.now();
                const ttl = 3600
                const expiry = now + ttl * 1000;
                for (const pojo of collection) {
                    const aliases = [];
                    const rawName = pojo.get('name') ?? pojo.name;
                    const name = rawName ? rawName.toLowerCase() : '';
                    if(name){
                        aliases.push(name);
                        this.pojoMap.set(name, {pojo,expiry});
                    }
                    if(pojo?.aliasNames?.length > 0){
                        for (const colName of pojo.aliasNames) {
                            this.pojoMap.set(colName,{pojo,expiry});
                            aliases.push(colName.toLowerCase());
                        }
                    }   
                    if (pojo?.listOfVariables?.length > 0) {
                        for (const variable of pojo.listOfVariables) {
                            for (const alias of aliases) {
                                this.fieldMap.set(`${alias}_${variable.key}`, variable.type);
                            }
                        }
                    }                 
                }
                console.log("Pojo master Prepared !!!");
            }
        } catch (error) {
           console.log("Error = " + error); 
        }
        
        
    }

    getPojoFromCollection(collectionName) {
        if (!collectionName) return null;
        return this.pojoMap.get(collectionName)?.pojo ?? null;
    }
    async getModel(collectionName) {
      let collection = this.getPojoFromCollection(collectionName);
      if(collection?.schemaDefinition && typeof collection?.schemaDefinition == 'object' && Object.keys(collection?.schemaDefinition).length > 0){
        return await this.getDynamicModel(collection);
      }else{
        const modelPath = this.getModulePath(collectionName);
        let model = null;
        if(modelPath){
            const filePath = Config.PACKAGE_PATH + modelPath +'.js';
            const projectRoot = process.cwd();
            const absolutePath = path.resolve(projectRoot, filePath);

            // Validate the file path and extension
            if (!absolutePath.endsWith('.js') && !absolutePath.endsWith('.mjs')) {
                throw new Error('The file path must end with .js or .mjs');
            }

            // Convert the absolute path to a file URL
            const fileUrl = pathToFileURL(absolutePath).href;
            try {
              const file = await import(fileUrl);
              model =  file.default;
            } catch (error) {
              console.log(error);
            }    
        }
        return model;
      }
    }
    // Function to dynamically create a model
    async getDynamicModel(modelRecord) {      
      // Create a Mongoose schema
      const schema = this.createShema(modelRecord);

      try {
        // Create a Mongoose model
        return mongoose.model(modelRecord.level, schema, modelRecord.collection_name);
      } catch (error) {
        console.error(error.message);
        return null;
      }
    }
    createShema(object){
      let schemaFields = object.schemaDefinition;
      let schema = new mongoose.Schema({
        ...(!object.baseEntity ? BaseEntity.schema.obj : {}), // Include BaseEntity fields if baseEntity is true
        ...schemaFields // Include fields from the fetched schemaDefinition
      });
      // Add a static property for file path
      schema.statics.modelFilePath = path.relative(process.cwd(), __filename);
      schema.plugin(IgnoreNull);
      return schema;
    }
    getModulePath(colName){
      const pojo = this.getPojoFromCollection(colName);
      return pojo?.class_name ?? null;
    }
    getFieldMap() {
      return this.fieldMap;
    }
    async prepareExportConfiguration() {
      const exportConfigurationList = await ExportConfiguration.find({}).exec();
      if(Array.isArray(exportConfigurationList) && exportConfigurationList.length > 0){
          for (const config of exportConfigurationList) {
              const key = config.name == null ? config.collectionName.toUpperCase() : config.name.toUpperCase();
              this.export_configuration.set(key, config);
          }
          console.log("ExportConfiguration List Cached...");
      }else{
        console.log("ExportConfiguration List not exists...");
      }
    }
    async prepareClientConfiguration(){
      const clientConfigurationList = await ClientConfiguration.find({}).exec();
        if (Array.isArray(clientConfigurationList) && clientConfigurationList.length > 0) {
            for (const config of clientConfigurationList) {
                this.clientConfigurations.set(config.refCode, config);
            }
            console.log("ClientConfiguration List Cached..");
        }else{
          console.log("ClientConfiguration List not exists..");
        }        
    }
    async prepareApplicationProperties(){
      const applicationPropertiesList = await ApplicationProperties.find({}).exec();
        if (Array.isArray(applicationPropertiesList) && applicationPropertiesList.length > 0) {
            for (const obj of applicationPropertiesList) {
                this.application_properties.set(obj.key, obj.value);
            }
            console.log("applicationProperties List Cached..");
        }else{
          console.log("applicationProperties List not exists..");
        }        
    }
    
    retriveAsStringList(col) {
      if (!col) return false;
      const pojo = this.getPojoFromCollection(col.toLowerCase());
      return pojo?.pick_as_string ?? false;
    }
    getConfiguration(refCode, type) {
      const config = this.clientConfigurations?.get(refCode);
      const settings = config?.settings;
      if (!settings) return null;
      return settings instanceof Map ? (settings.get(type) ?? null) : (settings[type] ?? null);
    }
    
    populateUserJsonInStaticDataCache(user){
        const fieldsToBeTakenForUser = ["name","email","code","mobile1","branch"];
        const userJson = JSON.parse(JSON.stringify(user));
        const newUser = {};
        for (const field of fieldsToBeTakenForUser) {
            commonUtil.populateFieldFromTo(userJson, newUser, field);
        }
        this.activeUserJSONMap.set(user.email.toLowerCase(), newUser);
    }
    getActiveUserJSONMap() {
      return this.activeUserJSONMap;
    }
    getPojoScope(col) {
      const colLowerCase = col.toLowerCase();
      const pojoMaster = this.getPojoFromCollection(colLowerCase);
      return pojoMaster?.scope ?? '';
    }
    getPrimaryKeysForPojo(name){
      const pojoMaster = this.getPojoFromCollection(name);
      if(Array.isArray(pojoMaster?.primaryKeys) && pojoMaster.primaryKeys.length > 0){
          return pojoMaster.primaryKeys;
      }
      return null;
    }
    getSeriesMethod(refCode, pojo){
      try {
          const clientConfig = this.clientConfigurations?.get(refCode);
          if (clientConfig?.series_methods) {
              return clientConfig.series_methods.find(exportedFileName => exportedFileName.applicable_pojos?.includes(pojo)) ?? null;
          }
      }catch (e){
          console.log("Error while fetching pdf name pattern");
      }
      return null;
    }
    async getApplicationProperties(key) {
        return this.application_properties.get(key) ?? null;
    }
    
  }
  // Ensure the singleton pattern
const instance = new CacheService();
Object.freeze(instance);
  
  module.exports = instance;