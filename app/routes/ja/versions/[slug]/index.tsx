import { createRoute } from 'honox/factory'
import { versionsHandler, versionsParams } from '../../../../../src/pages'

export default createRoute(versionsParams, versionsHandler('ja'))
