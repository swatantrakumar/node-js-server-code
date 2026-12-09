const { performance } = require("node:perf_hooks");
const PermissionHandler = require("../handler/permissionHandler");
const UserPermissionHandler = require("../handler/userPermissionHandler");

const userPermissionHandler = new UserPermissionHandler();
const permissionHandler = new PermissionHandler();

class UserController {

    static validateUser = async (req, res) =>  { 
        const startTime = performance.now();
        const result = {};      
        const roleName = req.params.roleName;         
        try {
            const user = await userPermissionHandler.getApplicationUser(req); 
            await permissionHandler.getPermissionLists(user,result,roleName);
            if (user) {
                user['chart'] = permissionHandler.getMongoPermission();
            }
            result['user'] = user;
            console.log(`getPermission: ${(performance.now() - startTime).toFixed(2)}ms`);
            res.send(result); 
        } catch (error) {
            console.error("validateUser error:", error);
            return res.status(500).send({ message: "Failed to validate user permissions." });
        }      
    }
}

module.exports = UserController;