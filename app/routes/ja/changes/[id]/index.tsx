import { createRoute } from 'honox/factory'
import { changeHandler, changeParams } from '../../../../../src/pages'

export default createRoute(changeParams, changeHandler('ja'))
