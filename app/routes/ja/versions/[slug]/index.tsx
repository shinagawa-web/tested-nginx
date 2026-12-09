import { createRoute } from 'honox/factory'
import { versionsHandler, versionsParams } from '../../../../pages'

export default createRoute(versionsParams, versionsHandler('ja'))
