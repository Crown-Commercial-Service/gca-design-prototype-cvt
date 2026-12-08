const govukPrototypeKit = require('govuk-prototype-kit')
const path = require('path')
const express = require(require.resolve('express', { paths: [require.resolve('govuk-prototype-kit')] }))
const router = govukPrototypeKit.requests.setupRouter()
const contracts = require('../../data/contracts.json')

const getSessionData = (req) => {
	if (!req.session.data) {
		req.session.data = {}
	}

	return req.session.data
}

const findContractByOcid = (ocid) => contracts.find((item) => item.ocid === ocid)

const getContractsByStatus = (status) => contracts.filter((item) => item.status === status)

const toNumber = (value) => {
	if (typeof value === 'number') {
		return Number.isFinite(value) ? value : 0
	}

	if (typeof value === 'string') {
		const trimmed = value.trim()

		if (trimmed.toLowerCase() === 'not provided') {
			return 0
		}

		const parsed = Number(trimmed.replace(/[£,\s]/g, ''))
		return Number.isFinite(parsed) ? parsed : 0
	}

	return 0
}

const getPercentage = (amount, total) => {
	if (!total) {
		return 0
	}

	return (amount / total) * 100
}

const formatPercentage = (value) => `${value.toFixed(1)}%`

const parseMoney = (value) => {
	if (typeof value !== 'string') return null
	const text = value.trim().replace(/^£\s*/, '')
	if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) return null
	const amount = Number(text.replace(/,/g, ''))
	return Number.isSafeInteger(Math.round(amount * 100)) ? amount : null
}

const setActiveContractOcid = (req, ocid) => {
	if (!findContractByOcid(ocid)) {
		return false
	}

	const sessionData = getSessionData(req)
	sessionData.activeContractOcid = ocid
	return true
}

const getActiveContractOcid = (req) => getSessionData(req).activeContractOcid

const upsertContractData = (ocid, updates) => {
	if (!ocid || !updates || Object.keys(updates).length === 0) {
		return
	}

	const contract = findContractByOcid(ocid)

	if (contract) {
		Object.assign(contract, updates)
	}
}

const persistJourneyDataToContract = (req, cashableSavings, baselineValue) => {
	const sessionData = getSessionData(req)
	const ocid = getActiveContractOcid(req)

	if (!ocid) {
		return null
	}

	const updates = {}
	const contract = findContractByOcid(ocid)

	if (sessionData['cashable-savings'] === 'yes') {
		updates.status = 'Completed'
	}

	const cashableSavingType = sessionData['cashable-savings-type'] || sessionData['savings-type']
	if (cashableSavingType && cashableSavingType !== 'choose') {
		updates.cashableSavingType = cashableSavingType
	}

	if (contract) {
		const contractAmount = toNumber(contract.contractValueDisplay || contract.value)
		updates.baselineValue = String(baselineValue)
		updates.cashableSavings = String(cashableSavings)
		updates.cashableSavingsPercentage = formatPercentage(getPercentage(cashableSavings, contractAmount))
	}

	upsertContractData(ocid, updates)

	return updates
}

// Real, navigable "Back" link target so tools that record link hotspots (e.g. Useberry)
// can follow it - a javascript: href isn't a trackable navigation.
router.use('/vendor/d3', express.static(path.join(__dirname, '../../../node_modules/d3')))
router.use('/vendor/d3.chart', express.static(path.join(__dirname, '../../../node_modules/d3.chart')))

router.get('/v4/back', (req, res) => {
	res.redirect(req.get('Referrer') || '/v4/dashboard')
})

// Unique: loads contract data for the list
router.get('/v4/contracts', (req, res) => {
	res.render('v4/post-procurement/contracts', { contracts })
})

// Unique: loads contract data for the list
router.get('/v4/contracts-completed', (req, res) => {
	res.render('v4/post-procurement/contracts-completed', { contracts: getContractsByStatus('Completed') })
})

// Unique: loads contract data for the list
router.get('/v4/contracts-in-progress', (req, res) => {
	res.render('v4/post-procurement/contracts-in-progress', { contracts: getContractsByStatus('In progress') })
})

// Unique: looks up a specific contract by ocid
router.get('/v4/calculation/:ocid', (req, res) => {
	const { ocid } = req.params
	setActiveContractOcid(req, ocid)
	const contract = findContractByOcid(ocid)

	if (!contract) {
		return res.status(404).render('v4/post-procurement/calculation-5', { contract: null, ocid })
	}

	const contractValue = toNumber(contract.contractValueDisplay || contract.value)
	const cashableSavings = toNumber(contract.cashableSavings)
	const nonCashableSavings = toNumber(contract.nonCashableSavings)
	const totalSavings = (Math.round(cashableSavings * 100) + Math.round(nonCashableSavings * 100)) / 100
	const peerAverageSavingsPercentageValue = 10

	const cashablePercentageOfContract = getPercentage(cashableSavings, contractValue)
	const nonCashablePercentageOfContract = getPercentage(nonCashableSavings, contractValue)
	const totalSavingsPercentageOfContract = getPercentage(totalSavings, contractValue)
	const savingsPercentageDifferenceValue = cashablePercentageOfContract - peerAverageSavingsPercentageValue
	const peerAverageSavingsValue = Math.round(contractValue * (peerAverageSavingsPercentageValue / 100))
	const savingsDifferenceValue = Math.round(contractValue * (savingsPercentageDifferenceValue / 100))

	const cashableShareOfTotal = getPercentage(cashableSavings, totalSavings)
	const nonCashableShareOfTotal = getPercentage(nonCashableSavings, totalSavings)
	const potentialCashSavings = Math.round(contractValue * (peerAverageSavingsPercentageValue / 100))
	const potentialOtherBenefits = Math.round(contractValue * 0.03)
	const sessionData = getSessionData(req)
	const potentialInputs = {
		region: sessionData.region || contract.region || 'North West',
		organisationType: sessionData.organisationType || contract.organisationType || 'Central government'
	}

	const calculationMetrics = {
		contractValue,
		cashableSavings,
		nonCashableSavings,
		totalSavings,
		peerAverageSavingsPercentageValue,
		peerAverageSavingsPercentageWidthValue: peerAverageSavingsPercentageValue.toFixed(1),
		peerAverageSavingsPercentage: formatPercentage(peerAverageSavingsPercentageValue),
		cashablePercentageOfContract: formatPercentage(cashablePercentageOfContract),
		cashablePercentageOfContractValue: cashablePercentageOfContract,
		cashablePercentageOfContractWidthValue: cashablePercentageOfContract.toFixed(1),
		nonCashablePercentageOfContract: formatPercentage(nonCashablePercentageOfContract),
		totalSavingsPercentageOfContract: formatPercentage(totalSavingsPercentageOfContract),
		totalSavingsPercentageOfContractValue: totalSavingsPercentageOfContract,
		savingsPercentageDifferenceValue,
		savingsPercentageDifference: formatPercentage(savingsPercentageDifferenceValue),
		peerAverageSavingsValue,
		savingsDifferenceValue,
		cashableShareOfTotal: formatPercentage(cashableShareOfTotal),
		nonCashableShareOfTotal: formatPercentage(nonCashableShareOfTotal),
		cashableShareOfTotalWidth: cashableShareOfTotal.toFixed(1),
		nonCashableShareOfTotalWidth: nonCashableShareOfTotal.toFixed(1),
		potentialCashSavings,
		potentialOtherBenefits,
		potentialTotalValue: potentialCashSavings + potentialOtherBenefits,
		regionalSavingsPercentageValue: 12,
		organisationTypeSavingsPercentageValue: 11,
		regionalSavingsValue: Math.round(contractValue * 0.12),
		organisationTypeSavingsValue: Math.round(contractValue * 0.11)
	}

	const calculationView = 'v4/post-procurement/calculation'

	return res.render(calculationView, { contract, calculationMetrics, potentialInputs })
})

router.get('/v4/calculation', (req, res) => {
	const ocid = getActiveContractOcid(req)

	if (!ocid) {
		return res.redirect('/v4/contracts')
	}

	return res.redirect(`/v4/calculation/${ocid}`)
})

// Unique: loads contract for cashable savings page (In progress contracts)
router.get('/v4/cashable-savings/:ocid', (req, res) => {
	const { ocid } = req.params
	setActiveContractOcid(req, ocid)
	const contract = findContractByOcid(ocid)

	if (!contract) {
		return res.status(404).render('v4/post-procurement/cashable-savings', { contract: null, ocid })
	}

	return res.render('v4/post-procurement/cashable-savings', { contract, ocid })
})

router.get('/v4/cashable-savings', (req, res) => {
	const ocid = getActiveContractOcid(req)
	const contract = ocid ? findContractByOcid(ocid) : null

	if (!ocid || !contract) {
		return res.redirect('/v4/contracts-in-progress')
	}

	return res.render('v4/post-procurement/cashable-savings', { contract, ocid })
})

// Backwards compatibility for older links
router.get('/v4/cashable-savings-category/:ocid', (req, res) => {
	return res.redirect(`/v4/cashable-savings/${req.params.ocid}`)
})

router.get('/v4/procurement-savings-summary', (req, res) => {
	const ocid = getActiveContractOcid(req)
	const contract = ocid ? findContractByOcid(ocid) : null

	if (!ocid || !contract) {
		return res.redirect('/v4/contracts-in-progress')
	}

	return res.render('v4/post-procurement/procurement-savings-summary', { contract, ocid })
})

router.post('/v4/procurement-savings-summary', (req, res) => {
	const ocid = getActiveContractOcid(req)
	const contract = ocid ? findContractByOcid(ocid) : null
	const addStrategicValue = getSessionData(req).addStrategicValue

	console.log("ocid: ", ocid)
	console.log("contract: ", contract)

	if (addStrategicValue === 'yes') {
		return res.redirect(`/v4/add-a-benefit`)
	}

	if (!ocid || !contract) {
		return res.redirect('/v4/contracts')
	}

	return res.redirect(`/v4/calculation`)
})

router.get('/v4/strategic-value-summary', (req, res) => {
	const ocid = getActiveContractOcid(req)
	const contract = ocid ? findContractByOcid(ocid) : null

	if (!ocid || !contract) {
		return res.redirect('/v4/contracts-in-progress')
	}

	return res.render('v4/post-procurement/strategic-value-summary', { contract, ocid })
})

router.get('/v4/dashboard', (req, res) => {
	const completedCount = getContractsByStatus('Completed').length
	const inProgressCount = getContractsByStatus('In progress').length

	return res.render('v4/dashboard', { completedCount, inProgressCount })
})

router.get('/v4/pre-procurement/cpv-code', (req, res) => {
	res.render('v4/pre-procurement/cpv-code')
})

router.post('/v4/pre-procurement/cpv-code', (req, res) => {
	const sessionData = getSessionData(req)

	if (req.body.cpvChoice === 'no') {
		return res.redirect('/v4/pre-procurement/what-are-you-buying')
	}

	sessionData.cpvCode = req.body.cpvCode || ''
	return res.redirect('/v4/pre-procurement/enter-cpv-code')
})

router.get('/v4/pre-procurement/enter-cpv-code', (req, res) => {
	res.render('v4/pre-procurement/enter-cpv-code')
})

router.post('/v4/pre-procurement/enter-cpv-code', (req, res) => {
	const sessionData = getSessionData(req)
	sessionData.cpvCode = req.body.cpvCode || ''
	sessionData.cpvDescription = req.body.cpvDescription || 'Description to be confirmed'
	return res.redirect('/v4/pre-procurement/confirm-cpv-code')
})

router.get('/v4/pre-procurement/confirm-cpv-code', (req, res) => {
	const sessionData = getSessionData(req)
	res.render('v4/pre-procurement/confirm-cpv-code', { cpv: sessionData })
})

router.get('/v4/pre-procurement/organisation-type', (req, res) => {
	res.render('v4/pre-procurement/organisation-type')
})

router.post('/v4/pre-procurement/confirm-cpv-code', (req, res) => {
	return res.redirect('/v4/pre-procurement/organisation-type')
})

router.post('/v4/pre-procurement/organisation-type', (req, res) => {
	getSessionData(req).organisationType = req.body.organisationType
	return res.redirect('/v4/pre-procurement/country')
})

router.get('/v4/pre-procurement/country', (req, res) => {
	res.render('v4/pre-procurement/country')
})

router.post('/v4/pre-procurement/country', (req, res) => {
	getSessionData(req).country = req.body.country
	return res.redirect('/v4/pre-procurement/region')
})

router.get('/v4/pre-procurement/region', (req, res) => {
	res.render('v4/pre-procurement/region', { country: getSessionData(req).country })
})

router.post('/v4/pre-procurement/region', (req, res) => {
	getSessionData(req).region = req.body.region
	return res.redirect('/v4/pre-procurement/contract-value')
})

router.get('/v4/pre-procurement/contract-value', (req, res) => {
	res.render('v4/pre-procurement/contract-value')
})

router.post('/v4/pre-procurement/contract-value', (req, res) => {
	getSessionData(req).contractValue = req.body.contractValue
	return res.redirect('/v4/pre-procurement/contract-start-date')
})

router.get('/v4/pre-procurement/contract-start-date', (req, res) => {
	res.render('v4/pre-procurement/contract-start-date')
})

router.post('/v4/pre-procurement/contract-start-date', (req, res) => {
	const sessionData = getSessionData(req)
	sessionData.contractStartDate = [req.body.contractStartDateDay, req.body.contractStartDateMonth, req.body.contractStartDateYear].filter(Boolean).join('/')
	return res.redirect('/v4/pre-procurement/contract-length')
})

router.get('/v4/pre-procurement/contract-length', (req, res) => {
	res.render('v4/pre-procurement/contract-length')
})

router.post('/v4/pre-procurement/contract-length', (req, res) => {
	getSessionData(req).contractLength = req.body.contractLength
	return res.redirect('/v4/pre-procurement/calculation')
})

router.get('/v4/pre-procurement/calculation', (req, res) => {
	const sessionData = getSessionData(req)
	const contractValue = toNumber(sessionData.contractValue)
	const potentialCashSavings = Math.round(contractValue * 0.1)
	const potentialOtherBenefits = Math.round(contractValue * 0.03)
	const contract = {
		ocid: 'pre-procurement',
		cpvCode: sessionData.cpvCode || 'Not provided',
		cpvDescription: sessionData.cpvDescription || 'Description to be confirmed',
		startDate: sessionData.contractStartDate || 'Not provided',
		endDate: 'Not provided'
	}
	const calculationMetrics = {
		contractValue,
		potentialCashSavings,
		potentialOtherBenefits,
		potentialTotalValue: potentialCashSavings + potentialOtherBenefits,
		peerAverageSavingsPercentageValue: 10,
		peerAverageSavingsPercentage: '10.0%',
		regionalSavingsPercentageValue: 12,
		organisationTypeSavingsPercentageValue: 11,
		regionalSavingsValue: Math.round(contractValue * 0.12),
		organisationTypeSavingsValue: Math.round(contractValue * 0.11)
	}
	const potentialInputs = {
		region: sessionData.region || 'Not provided',
		organisationType: sessionData.organisationType || 'Not provided'
	}

	return res.render('v4/post-procurement/calculation-4', { contract, calculationMetrics, potentialInputs, isPreProcurement: true })
})

router.get('/v4/add-a-saving', (req, res) => {
	res.render('v4/post-procurement/add-a-saving')
})

router.get('/v4/add-a-benefit', (req, res) => {
	res.render('v4/post-procurement/add-a-benefit')
})

router.get('/v4/baseline-value', (req, res) => {
	res.render('v4/post-procurement/baseline-value')
})

router.get('/v4/cashable-savings-type', (req, res) => {
	res.render('v4/post-procurement/cashable-savings-type')
})

// Unique: loads contract for declaration page reached at the start of the add-a-saving flow
router.get('/v4/declaration/:ocid', (req, res) => {
	const { ocid } = req.params
	setActiveContractOcid(req, ocid)
	const contract = findContractByOcid(ocid)

	if (!contract) {
		return res.status(404).render('v4/post-procurement/declaration', { contract: null, ocid })
	}

	const sessionData = getSessionData(req)
	delete sessionData.recordedBenefits
	delete sessionData.currentBenefitIndex
	delete sessionData['non-cashable-savings-value']
	return res.render('v4/post-procurement/declaration', { contract, ocid })
})

router.get('/v4/declaration', (req, res) => {
	res.render('v4/post-procurement/declaration')
})

router.get('/v4/declaration-bulk', (req, res) => {
	res.render('v4/post-procurement/declaration-bulk')
})

router.get('/v4/non-cashable-savings-value', (req, res) => {
	res.render('v4/post-procurement/non-cashable-savings-value')
})

router.get('/v4/non-cashable-type', (req, res) => {
	res.render('v4/post-procurement/non-cashable-type')
})

router.get('/v4/non-monetisable-type', (req, res) => {
	res.render('v4/post-procurement/non-monetisable-type')
})

// Get routes for start and sign-in pages
router.get('/v4/start', (req, res) => {
	res.render('v4/start')
})

router.get('/v4/sign-in', (req, res) => {
	res.render('v4/sign-in')
})

// Form submissions — redirect to next page
router.post('/v4/start', (req, res) => {
	res.redirect('/v4/sign-in')
})

router.post('/v4/sign-in', (req, res) => {
	res.redirect('/v4/contracts')
})

router.post('/v4/contracts', (req, res) => {
	res.redirect('/v4/contracts')
})

router.post('/v4/cashable-savings/', (req, res) => {
	if (!getActiveContractOcid(req) && req.body && req.body.ocid) {
		setActiveContractOcid(req, req.body.ocid)
	}

	if (!getActiveContractOcid(req)) {
		return res.redirect('/v4/contracts-in-progress')
	}

	const cashableSavings = req.session.data['cashable-savings']
	if (cashableSavings === 'yes') {
		return res.redirect(`/v4/cashable-savings-type`)
	}
	return res.redirect(`/v4/add-a-benefit`)
})

router.post('/v4/cashable-savings-type', (req, res) => {
	const ocid = getActiveContractOcid(req) || (req.body && req.body.ocid)

	if (ocid) {
		setActiveContractOcid(req, ocid)
	}

	return res.redirect('/v4/baseline-approach')
})

router.get('/v4/baseline-approach', (req, res) => {
	const ocid = getActiveContractOcid(req)
	const contract = ocid ? findContractByOcid(ocid) : null

	if (!ocid || !contract) {
		return res.redirect('/v4/contracts-in-progress')
	}

	return res.render('v4/post-procurement/baseline-approach', { contract, ocid })
})

router.post('/v4/baseline-approach', (req, res) => {
	const ocid = getActiveContractOcid(req)
	const contract = ocid && findContractByOcid(ocid)
	if (!contract) return res.redirect('/v4/contracts-in-progress')
	const saving = parseMoney(req.body['baseline-value'])
	if (saving === null) {
		return res.status(400).render('v4/post-procurement/baseline-approach', {
			contract, ocid, moneyError: 'Enter a cash saving in pounds and pence'
		})
	}
	const contractAmount = toNumber(contract.contractValueDisplay || contract.value)
	const baseline = (Math.round(contractAmount * 100) + Math.round(saving * 100)) / 100
	persistJourneyDataToContract(req, saving, baseline)
	return res.redirect('/v4/procurement-savings-summary')
})

router.post('/v4/baseline-value', (req, res) => {
	const ocid = getActiveContractOcid(req)
	const contract = ocid && findContractByOcid(ocid)
	if (!contract) return res.redirect('/v4/contracts-in-progress')
	const baseline = parseMoney(req.body['baseline-value'])
	if (baseline === null) {
		return res.status(400).render('v4/post-procurement/baseline-value', {
			moneyError: 'Enter a cost in pounds and pence'
		})
	}
	const contractAmount = toNumber(contract.contractValueDisplay || contract.value)
	const saving = Math.max((Math.round(baseline * 100) - Math.round(contractAmount * 100)) / 100, 0)
	persistJourneyDataToContract(req, saving, baseline)
	return res.redirect('/v4/procurement-savings-summary')
})

router.post('/v4/cashable-savings-category/:ocid', (req, res) => {
	setActiveContractOcid(req, req.params.ocid)
	const cashableSavings = getSessionData(req)['cashable-savings']
	if (cashableSavings === 'yes') {
		return res.redirect(`/v4/cashable-savings-type`)
	}
	return res.redirect(`/v4/add-a-benefit`)
})

router.post('/v4/strategic-value-summary', (req, res) => {
	const addStrategicValue = getSessionData(req)['addStrategicValue']
	if (addStrategicValue === 'yes') {
		delete getSessionData(req).currentBenefitIndex
		delete getSessionData(req)['non-cashable-savings-value']
		return res.redirect(`/v4/add-a-benefit`)
	}

	let ocid = getActiveContractOcid(req)
	if (!ocid && req.body && req.body.ocid) {
		ocid = req.body.ocid
		setActiveContractOcid(req, ocid)
	}

	if (!ocid) {
		return res.redirect('/v4/contracts')
	}

	return res.redirect(`/v4/calculation`)
})

router.post('/v4/add-a-benefit', (req, res) => {
	const ocid = getActiveContractOcid(req) || (req.body && req.body.ocid)
	if (ocid) {
		setActiveContractOcid(req, ocid)
	}

	const strategicValue = getSessionData(req)['strategic-value']
	if (strategicValue === 'non-cashable') {
		return res.redirect(`/v4/non-cashable-type`)
	}
	return res.redirect(`/v4/non-monetisable-type`)
})

router.post('/v4/non-cashable-type', (req, res) => {
	const ocid = getActiveContractOcid(req) || (req.body && req.body.ocid)
	if (ocid) {
		setActiveContractOcid(req, ocid)
	}

	return res.redirect(`/v4/non-cashable-savings-value`)
})

router.post('/v4/non-monetisable-type', (req, res) => {
	const ocid = getActiveContractOcid(req) || (req.body && req.body.ocid)
	if (ocid) {
		setActiveContractOcid(req, ocid)
	}

	return res.redirect(`/v4/strategic-value-summary`)
})

router.post('/v4/non-cashable-savings-value', (req, res) => {
	const ocid = getActiveContractOcid(req) || (req.body && req.body.ocid)
	if (ocid) {
		setActiveContractOcid(req, ocid)
	}

	const contract = ocid && findContractByOcid(ocid)
	if (!contract) return res.redirect('/v4/contracts-in-progress')
	const value = parseMoney(req.body['non-cashable-savings-value'])
	if (value === null) {
		return res.status(400).render('v4/post-procurement/non-cashable-savings-value', {
			contract, ocid, moneyError: 'Enter a benefit value in pounds and pence'
		})
	}
	const sessionData = getSessionData(req)
	if (!sessionData.recordedBenefits || sessionData.recordedBenefits.ocid !== ocid) {
		sessionData.recordedBenefits = { ocid, items: [] }
		delete sessionData.currentBenefitIndex
	}
	const benefits = sessionData.recordedBenefits.items
	const benefit = { type: sessionData['non-cashable-type'], value }
	if (Number.isInteger(sessionData.currentBenefitIndex) && benefits[sessionData.currentBenefitIndex]) {
		benefits[sessionData.currentBenefitIndex] = benefit
	} else {
		sessionData.currentBenefitIndex = benefits.length
		benefits.push(benefit)
	}
	const totalPence = benefits.reduce((total, item) => total + Math.round(item.value * 100), 0)
	upsertContractData(ocid, { nonCashableSavings: String(totalPence / 100) })
	return res.redirect(`/v4/strategic-value-summary`)
})

router.post('/v4/declaration/', (req, res) => {
	const ocid = getActiveContractOcid(req) || (req.body && req.body.ocid)

	if (ocid) {
		setActiveContractOcid(req, ocid)
		return res.redirect(`/v4/cashable-savings/${ocid}`)
	}

	return res.redirect('/v4/contracts-in-progress')
})

router.post('/v4/calculation/:ocid', (req, res) => {
	res.redirect(`/v4/calculation/${req.params.ocid}`)
})

router.post('/v4/dashboard', (req, res) => {
	res.redirect('/v4/dashboard')
})

router.post('/v4/add-a-saving', (req, res) => {
	return res.redirect('/v4/contracts-in-progress')
})

router.post('/v4/export', (req, res) => {
	res.redirect('/v4/export')
})

router.post('/v4/forgot-password', (req, res) => {
	res.redirect('/v4/forgot-password')
})

module.exports = router