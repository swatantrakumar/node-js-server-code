const jwt = require('jsonwebtoken');
const secretKey = require('../utils/jwtUtils');
const crypto = require('node:crypto');
// Importing User Schema
const User = require('../model/auth/user');
const CommonUtils = require('../utils/commonUtils');
const Config = require('../enum/config');
const CollectionHandler = require('../handler/collectionHandler');
const ApplicationUser = require('../model/permission/applicationUser');
const Operators = require('../enum/operator');
const InComingDataHandler = require('../handler/InComingDataHandler');
const ApplicationSetting = require('../model/generic/applicationSetting');
const EmailTemplateHandler = require('../handler/emailTemplateHandler');
const AccountStatus = require('../enum/accountStatus');


const commonUtils = new CommonUtils();
const collectionHandler = new CollectionHandler();
const inComingDataHandler = new InComingDataHandler();
const emailTemplateHandler = new EmailTemplateHandler();
const authMode = Config.AUTH.MODE;
const isUserEnabled = Config.AUTH.USER.ENABLED;
const sendmail = Config.AUTH.SEND_MAIL;

class AuthController {

    static decodeRequestBody(req, res) {
        try {
            if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
                return req.body;
            }
            if (typeof req.body !== 'string' || !req.body.trim()) {
                res.status(400).send({ message: "Request body is required." });
                return null;
            }
            return commonUtils.decodeBase64(req.body);
        } catch (err) {
            res.status(400).send({ message: "Invalid request payload." });
            return null;
        }
    }

    static login = async (req, res) => {
        const body = this.decodeRequestBody(req, res);
        if (!body) return;
        try {
            let applicationSettings = await collectionHandler.findAllDocuments(ApplicationSetting);
            let applicationSetting = applicationSettings[0];
            let user = await User.findOne({ email: body.userId });
            if (user) {
                if (user.enabled) {
                    const isValid = await user.validPassword(body.password);
                    if (isValid) {
                        let twoFactoreAuthentication = applicationSetting?.authenticationSettings?.twoFactorAuthentication;
                        if (twoFactoreAuthentication) {
                            if (user.disableTwoFactorAuthentication) {
                                twoFactoreAuthentication = false;
                            }
                        }
                        if (twoFactoreAuthentication) {
                            return await this.handleTwoFactorAuthenticationResponse(user, applicationSetting, res);
                        } else {
                            const accessToken = this.createJwtToken({ email: body.userId });
                            const refreshToken = this.createRefreshToken({ email: body.userId });
                            this.setRefreshTokenCookie(res, refreshToken);

                            let response = await this.handleSigninResponse(accessToken, this.handleSignin(user, applicationSetting), user);
                            response.expiresIn = 900; // 15 minutes standard
                            return res.status(200).send(response);
                        }
                    } else {
                        let response = await this.badCredentialHandle(user, applicationSetting);
                        return res.status(400).send(response);
                    }
                } else {
                    return res.status(400).send({
                        message: "User has not been verified."
                    });
                }
            } else {
                return res.status(400).send({
                    message: "User not Registered."
                });
            }
        } catch (error) {
            console.error("login error:", error);
            return res.status(500).send({ message: "Internal server error during login." });
        }
    }
    static signUp = async (req, res) => {
        const signUpRequest = this.decodeRequestBody(req, res);
        if (!signUpRequest) return;
        if (!signUpRequest.userId || !signUpRequest.email || !signUpRequest.password) {
            return res.status(400).send({ message: "userId, email, and password are required." });
        }

        let isAdmin = false;
        if (signUpRequest.admin) {
            isAdmin = signUpRequest.admin;
        }
        let appUser = null;

        if (await this.userExists(signUpRequest.userId.toLowerCase())) {
            if (authMode && authMode == 'email') {
                return res.status(400).send({ message: "This Email is already registerd." });
            } else {
                return res.status(400).send({ message: "This Phone Number is already registerd." });
            }
        }
        const verificationCode = crypto.randomBytes(32).toString('hex');

        // Creating empty user object
        let newUser = new User();

        // Initialize newUser object with request data    
        newUser.createdBy = signUpRequest.email;
        newUser.createdByName = signUpRequest.name;
        newUser.name = signUpRequest.name;
        newUser.email = signUpRequest.email;
        newUser.mobileNumber = signUpRequest.mobileNumber;
        newUser.enabled = isUserEnabled;
        newUser.user = signUpRequest.userId;
        newUser.accountStatus = "Active"
        newUser.verificationCode = verificationCode;


        // Call setPassword function to hash password
        await newUser.setPassword(signUpRequest.password);
        // Save newUser object to database
        try {
            appUser = await this.createAppUser(newUser);
        } catch (error) {
            console.error(error.stack);
            return res.status(400).send({
                message: "Failed to add user."
            });
        }
        let persistedUser = null;
        try {
            if (authMode == 'email') {
                if (!isUserEnabled) {
                    try {
                        await this.sendVerificationEmail(appUser, isAdmin, signUpRequest.domain, "Email_Verification");
                    } catch (error) {
                        return res.status(500).send({
                            message: "Some error occurred while Sending Mail."
                        });
                    }
                }
                persistedUser = await collectionHandler.findDocument(ApplicationUser, 'email', signUpRequest.email, Operators.EQUAL);
            } else {
                return res.status(501).send({
                    message: "SMS OTP service is not configured."
                });
            }
        } catch (error) {
            return res.status(500).send({
                message: "Some error occurred while sending mail or generating OTP."
            });
        }
        if (persistedUser == null) {
            let userObj = {};
            userObj.name = signUpRequest.name;
            userObj.email = signUpRequest.email.toLowerCase();
            userObj.mobile1 = signUpRequest.mobileNumber;
            await inComingDataHandler.saveOrUpdateMasterObject(new Map(), "user", userObj);
        }
        return res.status(200).send({ message: "User registered successfully" });
    }
    static forgetPassword = async (req, res) => {
        const fpRequest = this.decodeRequestBody(req, res);
        if (!fpRequest) return;
        let user = null;
        try {
            user = await User.findOne({ email: fpRequest.userId });
            if (user) {
                if (user.enabled) {
                    if (authMode == "email") {
                        user.passwordResetCode = this.randomNumeric(8);
                        user.resetCodeGenerateTime = commonUtils.getCurrentDate();
                        await this.updateAppUser(user);
                        await this.sendVerificationEmail(user, fpRequest.admin, "Your verification code is ", "Forgot_Password");
                    } else {
                        // implement otp forget password flow
                        // let otp =  twoFactorUtility.sendSmsAutoGenOtp(user.mobileNumber);
                        let otp = null;
                        if (otp && otp.get("Status") == "Success") {
                            user.passwordResetCode = otp.get("Details");
                            user.resetCodeGenerateTime = commonUtils.getCurrentDate();
                            await this.updateAppUser(user);
                        } else {
                            return res.status(500).send({
                                message: "Some error occurred while generating OTP"
                            });
                        }
                    }
                    return res.status(200).send({
                        message: "Reset password is successful, " +
                            "notification with a verification code has been sent to your registered user id"
                    });
                } else {
                    return res.status(400).send({
                        message: "User has not been enabled yet."
                    });
                }
            } else {
                return res.status(400).send({
                    message: "User not found."
                });
            }
        } catch (error) {
            return res.status(400).send({
                message: "User not Registered."
            });
        }
    }
    static resetPassword = async (req, res) => {
        const resetPasswordRequest = this.decodeRequestBody(req, res);
        if (!resetPasswordRequest) return;
        let user = null;
        try {
            user = await User.findOne({ email: resetPasswordRequest.userId });
            if (user) {
                let code = resetPasswordRequest.code;
                let newPassword = resetPasswordRequest.newPassword;
                if (authMode == "email") {
                    if (user.passwordResetCode && code == user.passwordResetCode) {
                        // Call setPassword function to hash password
                        await user.setPassword(newPassword);
                        user.lastPasswordResetDate = commonUtils.getCurrentDate();
                        user.passwordResetCode = "";
                        await this.updateAppUser(user);
                        return res.status(200).send({
                            message: "Reset password is successful"
                        });
                    } else {
                        return res.status(400).send({
                            message: "Verification code is invalid"
                        });
                    }
                } else {
                    // let otp =  twoFactorUtility.verifySmsOtp(user.passwordResetCode, code);
                    let otp = null;
                    if (otp && otp.get("Status") == "Success") {
                        await user.setPassword(newPassword);
                        user.lastPasswordResetDate = commonUtils.getCurrentDate();
                        user.passwordResetCode = "";
                        await this.updateAppUser(user);
                        return res.status(200).send({
                            message: "Reset password is successful"
                        });
                    } else {
                        return res.status(400).send({
                            message: "Verification code is invalid"
                        });
                    }
                }
            } else {
                return res.status(400).send({
                    message: "User not found."
                });
            }
        } catch (error) {
            return res.status(400).send({
                message: "User not Registered."
            });
        }
    }
    static changePassword = async (req, res) => {
        const changePasswordRequest = this.decodeRequestBody(req, res);
        if (!changePasswordRequest) return;
        let oldPassword = changePasswordRequest.currentPassword;
        let newPassword = changePasswordRequest.newPassword;
        const userId = req.user?.email;
        if (!userId) {
            return res.status(401).send({ message: "Unauthorized. Valid token required to change password." });
        }
        let user = null;
        try {
            user = await User.findOne({ email: userId });
            if (user) {
                const isValidNew = await user.validPassword(newPassword);
                const isValidOld = await user.validPassword(oldPassword);
                if (isValidNew) {
                    return res.status(400).send({
                        message: "New Password and Old Password cannot be same."
                    });
                } else if (isValidOld) {
                    await user.setPassword(newPassword);
                    user.lastPasswordResetDate = commonUtils.getCurrentDate();
                    await this.updateAppUser(user);
                    return res.status(200).send({
                        message: "Your password has been updated successfully."
                    });
                } else {
                    return res.status(400).send({
                        message: "Incorrect Current Password."
                    });
                }
            } else {
                return res.status(400).send({
                    message: "User not found."
                });
            }
        } catch (error) {
            return res.status(400).send({
                message: "User not Registered."
            });
        }
    }
    static verifyUser = async (req, res) => {
        let verifyRequest = this.decodeRequestBody(req, res);
        if (!verifyRequest) return;
        let user = null;
        try {
            user = await User.findOne({ email: verifyRequest.user });
            if (user) {
                if (authMode == "email") {
                    if (user.verificationCode && verifyRequest.code == user.verificationCode) {
                        user.enabled = true;
                        user.verificationCode = "";
                        await this.updateAppUser(user);
                        return res.status(200).send({
                            message: "User has been verified successfully"
                        });
                    } else {
                        return res.status(400).send({
                            message: "User Verification Failed"
                        });
                    }
                } else {
                    // let otp =  twoFactorUtility.verifySmsOtp(user.verificationCode, verifyRequest.code);
                    let otp = null;
                    if (otp && otp.get("Status") == "Success") {
                        user.enabled = true;
                        await this.updateAppUser(user);
                        return res.status(200).send({
                            message: "User has been verified successfully"
                        });
                    } else {
                        return res.status(400).send({
                            message: "User Verification Failed, OTP not matched"
                        });
                    }
                }
            } else {
                return res.status(400).send({
                    message: "UserId Entered is not correct."
                });
            }
        } catch (error) {
            return res.status(400).send({
                message: "User not Registered."
            });
        }
    }
    static twoFactorAuthentication = async (req, res) => {
        let twoFactorRequest = this.decodeRequestBody(req, res);
        if (!twoFactorRequest) return;
        let user = null;
        let userId = twoFactorRequest.userId;
        let code = twoFactorRequest.code;
        try {
            user = await User.findOne({ email: userId });
            if (user) {
                let applicationSettings = await collectionHandler.findAllDocuments(ApplicationSetting);
                let applicationSetting = applicationSettings[0];
                let authenticationtype = applicationSetting?.authenticationSettings?.twoFactorAuthenticationType;
                const sendAuthSuccess = async () => {
                    user.authenticationCode = "";
                    const accessToken = this.createJwtToken({ email: userId });
                    const refreshToken = this.createRefreshToken({ email: userId });
                    this.setRefreshTokenCookie(res, refreshToken);

                    let response = await this.handleSigninResponse(accessToken, this.handleSignin(user, applicationSetting), user);
                    response.expiresIn = 900;
                    return res.status(200).send(response);
                };

                if (authenticationtype == "email") {
                    if (user.authenticationCode && code == user.authenticationCode) {
                        return await sendAuthSuccess();
                    } else {
                        return res.status(400).send({
                            message: "Verification code is invalid"
                        });
                    }
                } else {
                    // let otp =  twoFactorUtility.verifySmsOtp(user.authenticationCode, code);
                    let otp = null;
                    if (otp && otp.get("Status") == "Success") {
                        return await sendAuthSuccess();
                    } else {
                        return res.status(400).send({
                            message: "Verification code is invalid"
                        });
                    }
                }
            } else {
                return res.status(400).send({
                    message: "UserId Entered is not correct."
                });
            }
        } catch (error) {
            return res.status(400).send({
                message: "User not Registered."
            });
        }
    }
    static async handleSigninResponse(token, message, appUser) {
        appUser.lastLoginTime = commonUtils.getCurrentDate();
        await this.updateAppUser(appUser);
        let responce = {}
        if (appUser.accountStatus && appUser.accountStatus.toLowerCase() == "locked") {
            responce = { message: message };
        } else if (message) {
            responce = { token: token, message: message };
        } else {
            if (appUser.wrongLoginAttempt && appUser.wrongLoginAttempt > 0) {
                appUser.wrongLoginAttempt = 0;
                appUser.wrongLoginAttemptTime = null;
                await this.updateAppUser(appUser);
            }
            responce = { token: token };
        }
        return responce;
    }
    static handleSignin(appUser, applicationSetting) {
        let lastPasswordResetDate = appUser.lastPasswordResetDate;
        let lastLoginDate = appUser.lastLoginTime;
        let accountStatus = appUser.accountStatus;
        let authenticationSetting = applicationSetting?.authenticationSettings ?? {};
        let lastLoginDays = authenticationSetting.allowedInactiveNumberOfDays ?? Number.MAX_SAFE_INTEGER;
        let resetDays = authenticationSetting.passwordAutoResetNumberOfDays ?? Number.MAX_SAFE_INTEGER;
        let resetNotifyDays = authenticationSetting.passwordAutoResetNotificationNumberOfDays ?? Number.MAX_SAFE_INTEGER;
        let applicationWrongLoginLockHour = authenticationSetting.accountLockTimeInHours ?? 1;

        let loginDays;
        if (lastLoginDate != null) {
            loginDays = commonUtils.calculateDateDifferenceInDays(lastLoginDate);
        } else {
            loginDays = 1;
        }
        let days = commonUtils.calculateDateDifferenceInDays(lastPasswordResetDate);
        let message = "";

        if (accountStatus && accountStatus.toLowerCase() == "locked") {
            message = this.handleLockedAccount(appUser, applicationWrongLoginLockHour);
        } else if (loginDays > lastLoginDays) {
            message = this.handleLastLogin(appUser);
        } else if (days > resetNotifyDays && days < resetDays) {
            message = "notify";
        }
        else if (days >= resetDays) {
            message = "reset";
        }
        return message;
    }
    static handleLockedAccount(appUser, hour) {
        let lockTime = appUser.lockTime;
        if (lockTime) {
            let accountLockTimeInHours = commonUtils.calculateDateDifferenceInHours(lockTime);
            if (accountLockTimeInHours >= hour) {
                appUser.accountStatus = AccountStatus.ACTIVE;
                appUser.lockTime = null;
                return "";
            }
        }
        return "Your Account is Locked, Connect to Admin!!!";
    }
    static handleLastLogin(appUser) {
        let message = "";
        appUser.accountStatus = AccountStatus.LOCKED;
        appUser.lockTime = null;
        message = "Your Account is Locked, Connect to Admin!!!";
        return message;
    }
    static setRefreshTokenCookie(res, refreshToken) {
        const isProd = process.env.NODE_ENV === 'production';
        res.cookie('refreshToken', refreshToken, {
            httpOnly: true,
            secure: isProd,
            sameSite: isProd ? 'none' : 'lax',
            maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in ms (standard format)
            path: '/'
        });
    }

    static createJwtToken(payload) {
        // Generate short-lived Access Token (15 minutes standard)
        const token = jwt.sign({ ...payload, type: 'access' }, secretKey.key, { expiresIn: '15m' });
        return token;
    }

    static createRefreshToken(payload) {
        // Generate long-lived Refresh Token (7 days standard)
        const token = jwt.sign({ ...payload, type: 'refresh' }, secretKey.key, { expiresIn: '7d' });
        return token;
    }
    static async userExists(userId) {
        const emailExists = await User.findOne({ email: userId });
        return emailExists;
    }
    static async createAppUser(newUser) {
        // Save newUser object to database
        try {
            const user = await newUser.save();
            console.log("User added successfully.");
            return user;
        } catch (err) {
            console.error("Error adding user:", err);
            throw err;
        }
    }
    static async updateAppUser(object) {
        const filter = { _id: object._id };  // or any other unique field
        const update = { $set: object };  // the fields to update
        const options = { upsert: true, new: true };  // upsert inserts if not found, new returns the updated doc
        let model = await collectionHandler.getModelForNewDb(object, '');
        let result = await model.findOneAndUpdate(filter, update, options);
    }
    static async sendVerificationEmail(appUser, admin, baseUrl, emailType) {
        if (sendmail) {
            let applicationSettings = null;
            let emailList = [];
            emailList.push(appUser.email);
            if (admin) {
                const settingsList = await collectionHandler.findAllDocuments(ApplicationSetting);
                applicationSettings = settingsList?.[0];
                if (applicationSettings?.authenticationSettings?.adminEmailId) {
                    emailList.push(applicationSettings.authenticationSettings.adminEmailId);
                }
            }
            if (emailType == "Email_Verification") {
                const url = `${baseUrl}/${appUser.verificationCode}/${appUser.email}`;
                await emailTemplateHandler.generateNotificationUsingTemplate("USER_NEW_ACCOUNT_TEMPLATE_JWT",
                    emailList, url);
            } else if (emailType == "Forgot_Password") {
                const url = `${baseUrl}/${appUser.passwordResetCode}`
                await emailTemplateHandler.generateNotificationUsingTemplate("USER_NEW_ACCOUNT_TEMPLATE",
                    emailList, url);
            } else if (emailType == "Authentication_Code") {
                const url = `${baseUrl}/${appUser.authenticationCode}`
                await emailTemplateHandler.generateNotificationUsingTemplate("TWO_FACTOR_AUTHENTICATION_TEMPLATE",
                    emailList, url);
            }
        }
    }
    static async badCredentialHandle(appUser, applicationSetting) {
        let msg = "Password Entered is not correct";
        let wrongLoginAttemptTime = appUser.wrongLoginAttemptTime;
        let wrongLoginAttempt = appUser.wrongLoginAttempt;
        let authenticationSetting = applicationSetting?.authenticationSettings ?? {};
        let loginAttempt = authenticationSetting.wrongLoginAttempt ?? 5;
        let accountLockTimeInHours = authenticationSetting.accountLockTimeInHours ?? 1;
        if (wrongLoginAttempt == null) {
            wrongLoginAttempt = 0;
        }
        let hour = 1;
        if (wrongLoginAttemptTime != null && wrongLoginAttempt >= loginAttempt) {
            hour = commonUtils.calculateDateDifferenceInHours(wrongLoginAttemptTime);
            if (hour >= accountLockTimeInHours) {
                appUser.wrongLoginAttempt = 0;
            }
        }
        if (wrongLoginAttempt >= loginAttempt) {
            if (appUser.accountStatus && appUser.accountStatus.toLowerCase() != "locked") {
                appUser.accountStatus = AccountStatus.LOCKED;
                appUser.lockTime = commonUtils.getCurrentDate();
                msg = "Your Account Locked for " + accountLockTimeInHours + " Hour!!!";
            }
        } else {
            appUser.wrongLoginAttempt = wrongLoginAttempt + 1;
            appUser.wrongLoginAttemptTime = commonUtils.getCurrentDate();
        }
        await this.updateAppUser(appUser);
        return { message: msg, wrongLoginAttempt: appUser.wrongLoginAttempt };
    }
    static randomNumeric(length) {
        let result = '';
        while (result.length < length) {
            result += crypto.randomInt(0, 10);
        }
        return result;
    }
    static async handleTwoFactorAuthenticationResponse(user, applicationSetting, res) {
        let response = {
            message: 'two_factor'
        }
        let authenticationtype = applicationSetting?.authenticationSettings?.twoFactorAuthenticationType;
        if (authenticationtype == "email") {
            user.authenticationCode = this.randomNumeric(8);
            user.authenticationCodeGenerateTime = commonUtils.getCurrentDate();
            await this.updateAppUser(user);
            await this.sendVerificationEmail(user, false, "Your Authentication code is:- ", "Authentication_Code");
        } else {
            // implement otp forget password flow
            // let otp = twoFactorUtility.sendSmsAutoGenOtpWithTemplate(user.mobileNumber,"AUTH_OTP");
            let otp = null;
            if (otp && otp.get("Status") == "Success") {
                user.authenticationCode = otp.get("Details");
                user.authenticationCodeGenerateTime = commonUtils.getCurrentDate();
                await this.updateAppUser(user);
            } else {
                response.message = "Some error occurred while generating OTP";
                return res.status(400).send(response);
            }
        }
        return res.status(200).send(response);
    }

    static refreshToken = async (req, res) => {
        try {
            const refreshToken = req.cookies?.refreshToken || req.body?.refreshToken;
            if (!refreshToken) {
                return res.status(401).send({ message: "Refresh token not found." });
            }

            let decoded;
            try {
                decoded = jwt.verify(refreshToken, secretKey.key, { algorithms: ['HS256'] });
            } catch (err) {
                return res.status(401).send({ message: "Invalid or expired refresh token." });
            }

            if (decoded.type && decoded.type !== 'refresh') {
                return res.status(401).send({ message: "Invalid token type for refresh." });
            }

            const user = await User.findOne({ email: decoded.email });
            if (!user) {
                return res.status(401).send({ message: "User not found." });
            }
            if (!user.enabled) {
                return res.status(401).send({ message: "User is disabled." });
            }
            if (user.accountStatus && user.accountStatus.toLowerCase() === 'locked') {
                return res.status(401).send({ message: "Account is locked." });
            }

            // Issue fresh 15-minute access token and rotate 7-day refresh token
            const newAccessToken = this.createJwtToken({ email: user.email });
            const newRefreshToken = this.createRefreshToken({ email: user.email });
            this.setRefreshTokenCookie(res, newRefreshToken);

            return res.status(200).send({
                token: newAccessToken,
                expiresIn: 900,
                message: "Token refreshed successfully."
            });
        } catch (error) {
            console.error("refreshToken error:", error);
            return res.status(500).send({ message: "Internal server error during token refresh." });
        }
    };

    static signOut = async (req, res) => {
        try {
            const isProd = process.env.NODE_ENV === 'production';
            res.clearCookie('refreshToken', {
                httpOnly: true,
                secure: isProd,
                sameSite: isProd ? 'none' : 'lax',
                path: '/'
            });
            return res.status(200).send({ message: "Signed out successfully." });
        } catch (error) {
            return res.status(500).send({ message: "Sign out failed." });
        }
    };
}

module.exports = AuthController;