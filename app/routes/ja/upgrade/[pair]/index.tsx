import { createRoute } from 'honox/factory'
import { upgradeHandler, upgradeParams } from '../../../../../src/pages'

export default createRoute(upgradeParams, upgradeHandler('ja'))
