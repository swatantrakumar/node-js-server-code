
const mongoose = require('mongoose');
const moment = require('moment');
const Reference = require('../model/reference');

// List of date formats
const dateFormats = [
    "YYYY-MM-DDTHH:mm:ss.SSSZ",
    "ddd, DD MMM YYYY HH:mm:ss z",
    "MMM D, YYYY, HH:mm:ss",
    "MMM D, YYYY, HH:mm:ss A",
    "MMM D, YYYY, h:mm:ss A",
    "MMM D, YYYY, hh:mm:ss A",
    "YYYY-MM-DDTHH:mm:ss.SS",
    "YYYY-MM-DDTHH:mm:ss.SSS",
    "YYYY-MM-DDTHH:mm:ss.SSSX",
    "DD/MM/YYYY HH:mm:ss",
    "YYYY-MM-DD HH:mm:ss",
    "DD.MM.YYYY HH:mm:ss",
    "DD/MM/YYYY HH:mm:ss.SS",
    "ddd MMM D HH:mm:ss Z YYYY",
    "DD/MMM/YYYY",
    "DD-MMM-YYYY",
    "DD/MM/YYYY",
    "YYYY-MM-DD",
    "D.M.YYYY",
    "DD-MM-YYYY"
];
class CommonUtils {
    
// Function to dynamically import models based on path
    
    getFieldList(schema, prefix = '') {
        const resultList = [];
        const targetSchema = schema?.schema ?? schema;
        if (!targetSchema?.eachPath) {
            return resultList;
        }
    
        const EmbeddedType = mongoose.Schema.Types.Subdocument || mongoose.Schema.Types.Embedded;

        // Iterate over schema paths
        targetSchema.eachPath((path, schemaType) => {
            // Full path with prefix
            const fullPath = prefix ? `${prefix}.${path}` : path;
    
            // Check if the type is a nested schema
            if (EmbeddedType && schemaType instanceof EmbeddedType) {
                // If it's a nested schema, recursively get its fields
                if (schemaType.schema === Reference) {
                    resultList.push(`${path}.code`);
                    resultList.push(`${path}.name`);
                    resultList.push(`${path}._id`);
                }else{
                    resultList.push(...this.getFieldList(schemaType.schema, fullPath));
                }                
            } else {
                resultList.push(fullPath);
            }
        });
    
        return resultList;
    }
    mapToObj(map) {
        const obj = {};
        for (const [key, value] of map.entries()) {
          if (value instanceof Map) {
            obj[key] = this.mapToObj(value);
          } else if (Array.isArray(value)) {
            obj[key] = value.map(item => (item instanceof Map ? this.mapToObj(item) : item));
          } else {
            obj[key] = value;
          }
        }
        return obj;
    }
    decodeBase64(encodeData){
        return JSON.parse(Buffer.from(encodeData, 'base64').toString('utf-8'));
    }
    
    getReference(obj){
        const ref = {};
        if(obj?._id) ref._id = obj._id;
        if(obj?.code) ref.code = obj.code;
        if(obj?.serialId) ref.serialId = obj.serialId;
        if(obj?.name) ref.name = obj.name;
        return ref;
    }
    getExcludeColumns(excludeFields){
        return excludeFields?.length > 0 ? excludeFields.map(field => `-${field}`).join(' ') : '';
    }
    getSelectColumns(selectFields){
        return selectFields?.length > 0 ? selectFields.join(' ') : '';
    }
    cloneObject(obj){
        if (obj === undefined || obj === null) return obj;
        return JSON.parse(JSON.stringify(obj));
    }
    parseBoolean(value) {
        return String(value).toLowerCase() === 'true';
    }
    convertStringToDate(strDate) {
        return moment(strDate, "DD/MM/YYYY").toDate();
    }
    endOfDay(date) {
        const endOfDayDate = new Date(date);        
        // Set the time to 23:59:59.999
        endOfDayDate.setHours(23, 59, 59, 999);        
        return endOfDayDate;
    }
    setDateToMidnight(date) {
        const midnightDate = new Date(date);        
        // Set the time to 00:00:00.000
        midnightDate.setHours(0, 0, 0, 0);        
        return midnightDate;
    }
    getDateAfterDays(aDate, n) {
        const newDate = new Date(aDate);        
        // Add n days to the date (or subtract if n is negative)
        newDate.setDate(newDate.getDate() + n);
        
        return newDate;
    }
    convertDateToStandardDateTimeWithFormat(date, pattern) {        
        return moment(date).format(pattern);
    }
    convertMilliSecondToDate(dateMilliseconds) {
        // Format in IST (GMT+5:30) without requiring moment-timezone
        return moment(dateMilliseconds).utcOffset('+05:30').format("DD-MM-YYYY hh:mm:ss Z");
    }
    changeStringDateToSpecificFormat(date, pattern) {
        const parsedDate = moment(date, pattern, true);
        if (!parsedDate.isValid()) {
            throw new Error('Invalid date or pattern');
        }
        return parsedDate.toDate();
    }
    removeSpecialCharactersByWithSameCase(str, separator) {
        if (str && str.trim() !== "") {
            return str.replace(/[^0-9a-zA-Z]/g, separator);
        }
        return null;
    }
    getMonth(date) {
        if (!date) return null;
        return moment(date).format('MM');
    }
    getFinancialDay(date) {
        return this.getYYMMDD(date);
    }    
    getYYMMDD(date) {
        if (!date) return null;
        return moment(date).format('YYMMDD');
    }
    addCurrentTimeInDate(date) {
        if (!date) return null;
    
        const now = moment(); // Current date and time
        const currentHour = now.hour();
        const currentMinute = now.minute();
        const currentSecond = now.second();
    
        // Set the time of the provided date to the current time
        return moment(date)
            .set({ hour: currentHour, minute: currentMinute, second: currentSecond, millisecond: 0 })
            .toDate();
    }
    getFinancialYear(date) {
        if (!date) return null;
    
        const year = moment(date).format('YYYY');
        const month = Number.parseInt(moment(date).format('MM'), 10);
    
        return month <= 3 ? (Number.parseInt(year, 10) - 1).toString() : year;
    }
    allobject(){
        return {
            _id: "ALL",
            name: "All",
            code: "ALL"
        }
    };
    getReferenceJsonObject(il,name='') {        
        const obj = new Map();
        try {
            obj.set( "_id", il._id ? il._id.toString():"");
            if(il.code){
                obj.set( "code", il.code.toString() );
            }  else if(il.serialId){
                obj.set( "code", il.serialId.toString());
            }
            obj.set('name', name === "" 
                            ? (il.name ?? obj.get("code"))
                            : name);
            if(il.type){
                obj.set( "type", il.type.toString());
            }
            obj.set("version", il.version || 0);
        }catch (e){
            console.error(e.stack);
        }
        return obj;
    }
    populateFieldFromTo(from,to,field){
        try {
            if (!from || !to) return;
            const hasField = from instanceof Map ? from.has(field) : Object.hasOwn(from, field);
            const value = from instanceof Map ? from.get(field) : from[field];
            if (hasField && value) {
                if (to instanceof Map) {
                    to.set(field, value);
                } else {
                    to[field] = value;
                }
            } else {
                console.log(`${field} does not exist in from_Json`);
            }
        } catch (e) {
            console.error(e.stack);
        }
    }
    getJsonAcceptableDate(date) {
        if (date != null) {            
            return moment(date).utc().format("ddd, DD MMM YYYY HH:mm:ss [GMT]");
        }
        return null;
    }
    getTrimmedString(string) {
        if (string && string.trim() !== "") {
            return string.replace(/[^0-9a-zA-Z]/g, "").toUpperCase();
        }
        return null;
    }
    getValueFromJSONObject(parentObj, jsonfield){
        let childObject = parentObj;
        if (jsonfield) {
            const fields = jsonfield.split(/\./);
            if (fields.length > 0) {
                for (const field of fields) {
                    childObject = this.getChildJSONObject(childObject, field);                    
                }
            } else {
                childObject = this.getChildJSONObject(childObject, jsonfield);
            }
        }
        return childObject;
    }
    getChildJSONObject(parentObject, child) {
        if (child && parentObject) {
            if (Array.isArray(parentObject)) {
                return parentObject[Number.parseInt(child, 10)];
            }
            const value = parentObject[child];
            return value ?? null;
        }
        return null;
    }
    copyProperties(source, target) {
        try {
            if (source && target) {
                Object.assign(target, source);
            }
        } catch (error) {
            console.error('Error during copyProperties:', error);
        }
    }
    hasKeyInJsonObject(jsonObject, key) {
        return jsonObject !== null && jsonObject !== undefined && Object.hasOwn(jsonObject, key) && jsonObject[key] !== null;
    }
    getDecimalAmount(value) {
        try {
            const parsedValue = Number.parseFloat(value);
            if (Number.isNaN(parsedValue)) {
                throw new Error("Invalid number");
            }
            return Number.parseFloat(parsedValue.toFixed(2)); // Ensures 2 decimal places
        } catch (e) {
            return 0.0;
        }
    }
    getDate(invdate) {
        const dummyDate = new Date(2099, 11, 2); // December 2, 2099
    
        // Check if the input is numeric and parseable
        if (!Number.isNaN(Number.parseFloat(invdate)) && Number.isFinite(Number(invdate))) {
            return new Date(Number.parseFloat(invdate));
        } else {
            // Handle different invalid or special cases
            const invalidValues = ['null', '0', 'N-A', 'N/A', 'N.A.', 'N.A'];
            if (invdate && !invalidValues.includes(invdate.trim())) {
                // Normalize date string by removing spaces and replacing slashes with dashes
                invdate = invdate.replace(/\s+/g, '').replaceAll('/', '-');
    
                // Define patterns and corresponding regular expressions
                const patterns = {
                    'MM-yy': /^\d{2}-\d{2}$/,
                    'dd-MMM-yyyy': /^\d{2}-[A-Za-z]{3}-\d{4}$/,
                    'yyyy-MM-dd': /^\d{4}-\d{2}-\d{2}$/,
                    'dd-MM-yyyy': /^\d{2}-\d{2}-\d{4}$/,
                    'dd-MMM-yy': /^\d{2}-[A-Za-z]{3}-\d{2}$/,
                    'MM-yyyy': /^\d{2}-\d{4}$/,
                    'dd-MM-yy': /^\d{2}-\d{2}-\d{2}$/,
                    'MMM-yyyy': /^[A-Za-z]{3}-\d{4}$/
                };
    
                // Check which pattern matches the input
                for (const [pattern, regex] of Object.entries(patterns)) {
                    if (regex.test(invdate)) {
                        // Normalize to a format that JavaScript can parse, like yyyy-MM-dd
                        const parts = invdate.split('-');
                        let formattedDate;
    
                        switch (pattern) {
                            case 'MM-yy':
                                formattedDate = `20${parts[1]}-${parts[0]}-01`; // Assumes the day is the 1st
                                break;
                            case 'dd-MMM-yyyy':
                                formattedDate = `${parts[2]}-${parts[1]}-${parts[0]}`;
                                break;
                            case 'yyyy-MM-dd':
                                formattedDate = invdate;
                                break;
                            case 'dd-MM-yyyy':
                                formattedDate = `${parts[2]}-${parts[1]}-${parts[0]}`;
                                break;
                            case 'dd-MMM-yy':
                                formattedDate = `20${parts[2]}-${parts[1]}-${parts[0]}`;
                                break;
                            case 'MM-yyyy':
                                formattedDate = `${parts[1]}-${parts[0]}-01`; // Assumes the day is the 1st
                                break;
                            case 'dd-MM-yy':
                                formattedDate = `20${parts[2]}-${parts[1]}-${parts[0]}`;
                                break;
                            case 'MMM-yyyy':
                                formattedDate = `${parts[1]}-${parts[0]}-01`; // Assumes the day is the 1st
                                break;
                        }
    
                        return new Date(formattedDate);
                    }
                }
            }
        }
        return dummyDate;
    }
    convertJsonStringToDate(date) {
        const [month, day, year, time, period] = date.split(/[\s,]+/);
        const formattedDate = `${month} ${day}, ${year} ${time} ${period}`;
        
        const parsedDate = new Date(formattedDate);
        
        if (Number.isNaN(parsedDate.getTime())) {
            throw new Error('Unable to parse date');
        }
        
        return parsedDate;
    }
    convertDateToTime(date, format) {
        // Moment expects the date to be in JavaScript Date format, so passing the Date object directly
        return moment(date).format(format);
    }
    getValueFromJSONObjectFromAnyLevel(parentObj, jsonField) {
        try {
            let childObject = parentObj;
    
            if (jsonField) {
                const fields = jsonField.split('.'); // Split the jsonField by '.'
                
                if (fields.length > 0) {
                    // Traverse through the nested JSON fields
                    childObject = this.getChildJSONObjectFromField(childObject, fields, 0, fields.length - 1);
                } else {
                    // Handle the case where jsonField doesn't contain any '.'
                    childObject = this.getChildJSONObject(childObject, jsonField);
                }
            }
    
            return childObject;
        } catch (error) {
            console.error(error);
            return ""; // Return empty string on failure
        }
    }
    getChildJSONObjectFromField(parentObject, fields, startIndex, endIndex) {
        // Base case: if we've reached the end of the field chain
        if (startIndex === endIndex || startIndex > endIndex) {
            if (Array.isArray(parentObject)) {
                // If the parentObject is an array, return the indexed value
                return parentObject[Number.parseInt(fields[endIndex], 10)];
            } else if (typeof parentObject === 'object' && parentObject !== null) {
                // Handle objects (can be Array, plain object, or JSON objects)
                return parentObject[fields[endIndex]];
            }
            return null; // If it's not an array or object, return null
        }
    
        // Recursive case: if we are still processing the fields
        if (Array.isArray(parentObject)) {
            // Handle array traversal
            return this.getChildJSONObjectFromField(parentObject[Number.parseInt(fields[startIndex], 10)], fields, startIndex + 1, endIndex);
        } else if (typeof parentObject === 'object' && parentObject !== null) {
            if (Object.hasOwn(parentObject, fields[startIndex])) {
                return this.getChildJSONObjectFromField(parentObject[fields[startIndex]], fields, startIndex + 1, endIndex);
            }
            return null; // If the object doesn't contain the expected field, return null
        }
        return null;
    }
    getObjectIdFromListOfReference(references) {
        const _ids = [];
    
        if (references?.length > 0) {
            for (const department of references) {
                if (department?._id) {
                    _ids.push(department._id);
                }
            }
        }
    
        return _ids;
    }
    getIdFromListOfReference(references) {
        const _ids = [];
        if (references?.length > 0) {
            for (const department of references) {
                _ids.push(department?._id);
            }
        }
        return _ids;
    }
    getResultChildObject(field, object) {
        return {
            field,
            data: object
        };
    }
    calculateDateDifferenceInHours(lastSignInDate) {
        if (lastSignInDate) {
            try {
                const oldDate = new Date(lastSignInDate);
                const currentDate = new Date();
                const differenceInHours = (currentDate - oldDate) / (1000 * 60 * 60);
                return Math.floor(differenceInHours);
            } catch (error) {
                console.error("Invalid date format:", lastSignInDate, error);
            }
        }
        return 0;
    }
    getCurrentDate(){
        return new Date();
    }
    calculateDateDifferenceInDays(lastSignInDate) {
        if (lastSignInDate) {
            try {
                const oldDate = new Date(lastSignInDate);
                const currentDate = new Date();
                const differenceInDays = (currentDate - oldDate) / (1000 * 60 * 60 * 24);
                return Math.floor(differenceInDays);
            } catch (error) {
                console.error("Invalid date format:", lastSignInDate, error);
            }
        }
        return 0;
    }
    getDateFormat(value) {
        for (const fmt of dateFormats) {
            try {
                // Try parsing the date with the current format
                const parsedDate = moment(value, fmt, true); // true ensures strict parsing
    
                if (parsedDate.isValid()) {
                    // Reformat the date and compare it to the original value
                    const formattedDate = parsedDate.format(fmt);
                    const splittedDate = formattedDate.split(" ");
                    const valid = splittedDate.every(datePart => value.includes(datePart));
    
                    if (formattedDate === value || valid) {
                        return fmt; // Return the matching format
                    }
                }
            } catch (error) {
                console.log(`Error parsing date: ${error.message}`);
            }
        }
    
        // Special cases for specific suffixes
        if (value.endsWith("+00:00")) {
            return "YYYY-MM-DDTHH:mm:ss.SSSX";
        } else if (value.endsWith("T18:30:00.000Z")) {
            return "YYYY-MM-DDTHH:mm:ss.SSX";
        }
    
        console.log(`Could not identify DateFormat for ${value}`);
        return null;
    }
    convertDateToString(date, format) {
        return moment(date).format(format);
    }
    getStringFromListOfString(stringList, separator) {
        if (stringList?.length > 0) {
            return stringList.join(separator);
        }
        return null;
    }
}

module.exports = CommonUtils;