const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const nunjucks = require(require.resolve('nunjucks', { paths: [require.resolve('govuk-prototype-kit')] }))

const root = path.join(__dirname, '..')
const routesPath = path.join(root, 'app/views/v3/routes.js')
const contractId = 'ocds-b5fd17-c1a2b3c4-6666-4000-a000-000000000006'
const filters = {}
vm.runInNewContext(fs.readFileSync(path.join(root, 'app/filters.js'), 'utf8'), {
	require: () => ({ views: { addFilter: (name, filter) => { filters[name] = filter } } })
})

function createJourney () {
	const handlers = { get: {}, post: {} }
	const router = {
		get: (route, handler) => { handlers.get[route] = handler },
		post: (route, handler) => { handlers.post[route] = handler },
		use: () => {}
	}
	const contracts = JSON.parse(fs.readFileSync(path.join(root, 'app/data/contracts.json'), 'utf8'))
	const mockRequire = (name) => {
		if (name === 'govuk-prototype-kit') return { requests: { setupRouter: () => router } }
		if (name === '../../data/contracts.json') return contracts
		if (name === 'mock-express') return { static: () => () => {} }
		return require(name)
	}
	mockRequire.resolve = (name) => name === 'express' ? 'mock-express' : name
	vm.runInNewContext(fs.readFileSync(routesPath, 'utf8'), {
		require: mockRequire, module: { exports: {} }, __dirname: path.dirname(routesPath), console
	})
	const req = { session: { data: { activeContractOcid: contractId, 'cashable-savings': 'yes' } }, params: {}, query: {}, body: {} }
	const res = {
		statusCode: 200,
		status (code) { this.statusCode = code; return this },
		render (view, data) { return { view, data, status: this.statusCode } },
		redirect (url) { return { url, status: this.statusCode } }
	}
	const submit = (route, body) => {
		req.body = body
		Object.assign(req.session.data, body)
		res.statusCode = 200
		return handlers.post[route](req, res)
	}
	const results = () => {
		req.params = { ocid: contractId }
		return handlers.get['/v3/calculation/:ocid'](req, res).data.calculationMetrics
	}
	return { req, submit, results, contracts }
}

function renderChart (file, metrics) {
	const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(root, 'app/views')))
	env.addFilter('poundsWithCommas', value => '£' + Number(value).toLocaleString('en-GB'))
	return env.render('v3/includes/calculation/' + file, { calculationMetrics: metrics }).replace(/\s+/g, ' ')
}

function renderSummary (data, version = 'v3', page = 'strategic-value-summary') {
	const loader = new nunjucks.FileSystemLoader(path.join(root, 'app/views'))
	const getSource = loader.getSource.bind(loader)
	loader.getSource = name => name === version + '/layouts/ccs.html'
		? { src: '{% block content %}{% endblock %}', path: name, noCache: true }
		: getSource(name)
	const env = new nunjucks.Environment(loader)
	env.addFilter('poundsWithCommas', value => '£' + Number(value).toLocaleString('en-GB'))
	env.addFilter('nonCashableSavingsQuestion', value => value)
	env.addFilter('savingCategoryLabel', filters.savingCategoryLabel)
	env.addGlobal('govukSummaryList', options => JSON.stringify(options))
	env.addGlobal('govukRadios', () => '')
	env.addGlobal('govukButton', () => '')
	return env.render(version + '/post-procurement/' + page + '.html', { data, contract: { ocid: contractId, value: 62000 } })
}

function renderInvalidForm (file, data, moneyError) {
	const loader = new nunjucks.FileSystemLoader([
		path.join(root, 'app/views'),
		path.join(root, 'node_modules/govuk-frontend/dist')
	])
	const getSource = loader.getSource.bind(loader)
	loader.getSource = name => name === 'v3/layouts/ccs.html'
		? { src: '{% block content %}{% endblock %}', path: name, noCache: true }
		: getSource(name)
	const env = new nunjucks.Environment(loader)
	env.addFilter('poundsWithCommas', value => '£' + Number(value).toLocaleString('en-GB'))
	for (const name of ['govukInput', 'govukInsetText', 'govukButton', 'govukRadios']) {
		env.addGlobal(name, options => JSON.stringify(options))
	}
	return env.render('v3/post-procurement/' + file, { data, moneyError, contract: { ocid: contractId, value: 62000 } })
}

test('entered cash savings and multiple benefits contribute to the total once', () => {
	const journey = createJourney()
	journey.submit('/v3/baseline-approach', { 'baseline-value': '10,000.25' })
	let metrics = journey.results()
	assert.equal(metrics.cashableSavings, 10000.25)
	assert.equal(journey.contracts.find(contract => contract.ocid === contractId).baselineValue, '72000.25')
	journey.submit('/v3/non-cashable-savings-value', { 'non-cashable-savings-value': '2,000.10', 'non-cashable-type': 'First' })
	journey.submit('/v3/strategic-value-summary', { addStrategicValue: 'yes' })
	journey.submit('/v3/non-cashable-savings-value', { 'non-cashable-savings-value': '3000.20', 'non-cashable-type': 'Second' })
	journey.submit('/v3/non-cashable-savings-value', { 'non-cashable-savings-value': '3000.20', 'non-cashable-type': 'Second' })
	journey.submit('/v3/strategic-value-summary', { addStrategicValue: 'no' })
	metrics = journey.results()
	assert.equal(metrics.cashableSavings, 10000.25)
	assert.equal(metrics.nonCashableSavings, 5000.3)
	assert.equal(metrics.totalSavings, 15000.55)
	assert.equal(journey.req.session.data.recordedBenefits.items.length, 2)
	const summary = renderSummary(journey.req.session.data)
	assert.ok(summary.includes('Benefit savings 1'))
	assert.ok(summary.includes('Benefit savings 2'))
	assert.ok(summary.includes('£2,000.1'))
	assert.ok(summary.includes('£3,000.2'))

	journey.submit('/v3/non-cashable-savings-value', { 'non-cashable-savings-value': '2500', 'non-cashable-type': 'Second' })
	assert.equal(journey.results().nonCashableSavings, 4500.1)
})

test('legacy baseline form retains baseline-cost semantics', () => {
	const journey = createJourney()
	journey.submit('/v3/baseline-value', { 'baseline-value': '72000' })
	assert.equal(journey.results().cashableSavings, 10000)
})

test('pence amounts add without floating-point artefacts', () => {
	const journey = createJourney()
	journey.submit('/v3/baseline-approach', { 'baseline-value': '0.10' })
	journey.submit('/v3/non-cashable-savings-value', { 'non-cashable-savings-value': '0.20' })
	assert.equal(journey.results().totalSavings, 0.3)
})

test('invalid savings and benefit values show errors without updating results', () => {
	const journey = createJourney()
	const invalidSaving = journey.submit('/v3/baseline-approach', { 'baseline-value': 'not money' })
	assert.equal(invalidSaving.status, 400)
	assert.equal(journey.results().cashableSavings, 8000)
	const invalidBenefit = journey.submit('/v3/non-cashable-savings-value', { 'non-cashable-savings-value': '-20' })
	assert.equal(invalidBenefit.status, 400)
	assert.equal(journey.results().nonCashableSavings, 0)
	assert.ok(renderInvalidForm('baseline-approach.html', journey.req.session.data, invalidSaving.data.moneyError).includes('Enter a cash saving in pounds and pence'))
	assert.ok(renderInvalidForm('non-cashable-savings-value.html', journey.req.session.data, invalidBenefit.data.moneyError).includes('Enter a benefit value in pounds and pence'))
})

test('comparison headings reflect above, below, equal and mixed benchmarks', () => {
	const metrics = { peerAverageSavingsPercentageValue: 10, regionalSavingsPercentageValue: 12, organisationTypeSavingsPercentageValue: 11 }
	for (const [rate, savingsText, locationText, organisationText] of [
		[15.7, '5.7 percentage points above', 'exceeded all regional', 'higher than all organisation'],
		[5, '5 percentage points below', 'below all regional', 'below all organisation'],
		[10, 'the same as the peer average', 'compared with regional', 'compared with organisation']
	]) {
		const data = { ...metrics, cashablePercentageOfContractValue: rate, cashablePercentageOfContract: rate + '%' }
		assert.ok(renderChart('chart-savings-rate.html', data).includes(savingsText))
		assert.ok(renderChart('chart-peer-by-location.html', data).includes(locationText))
		assert.ok(renderChart('chart-peer-by-organisation-type.html', data).includes(organisationText))
	}
})

test('zero savings do not produce an invalid donut chart', () => {
	const html = renderChart('chart-value-split.html', { totalSavings: 0, cashableSavings: 0, nonCashableSavings: 0, cashableShareOfTotal: '0.0%', nonCashableShareOfTotal: '0.0%' })
	assert.ok(html.includes('No cash savings or other benefits have been recorded'))
	assert.ok(!html.includes('drawOrganisationChart'))
})

test('a non-monetisable benefit remains visible alongside monetary benefits', () => {
	const journey = createJourney()
	journey.submit('/v3/non-cashable-savings-value', { 'non-cashable-savings-value': '2000', 'non-cashable-type': 'First' })
	journey.submit('/v3/strategic-value-summary', { addStrategicValue: 'yes' })
	journey.req.session.data['strategic-value'] = 'non-monetisable'
	journey.req.session.data['non-monetisable-type'] = 'Improved services'
	const summary = renderSummary(journey.req.session.data)
	assert.ok(summary.includes('£2,000'))
	assert.ok(summary.includes('Improved services'))
	assert.equal(journey.results().nonCashableSavings, 2000)
})

test('summaries show plain-English labels for legacy saving categories', () => {
	for (const version of ['v3', 'v4']) {
		const data = {
			'cashable-savings': 'yes',
			'cashable-savings-type': 'cashable',
			'strategic-value': 'non-cashable',
			'non-cashable-type': 'Prevented a price rise',
			'non-cashable-savings-value': '100'
		}
		const procurement = renderSummary(data, version, 'procurement-savings-summary')
		const benefits = renderSummary(data, version)
		assert.ok(procurement.includes('Cash savings'))
		assert.ok(benefits.includes('Cash savings'))
		assert.ok(benefits.includes('Protections that freeze prices or avoid future cost increases'))
		assert.ok(benefits.includes('Prevented a price rise'))
		data['cashable-savings-type'] = 'Collaborative procurement'
		assert.ok(renderSummary(data, version).includes('Collaborative procurement'))
	}
	assert.equal(filters.savingCategoryLabel('non-monetisable'), 'Benefits that improve performance or meet policy goals')
})
