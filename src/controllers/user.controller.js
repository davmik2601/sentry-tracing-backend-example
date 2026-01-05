import {spanClass} from '../utils/sentry/span-class.js'

class UserController {
  /**
   * Get me
   * @param {AuthRequestType} req
   * @return {Promise<AuthUserType>}
   */
  async getMe(req) {
    return {
      ...req.user,
      // other custom fields here if needed
    }
  }
}

// Wrap methods with Sentry spans
spanClass(UserController, {op: 'controller'})

export const userController = new UserController()
